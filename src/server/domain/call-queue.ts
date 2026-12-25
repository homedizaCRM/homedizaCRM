import "server-only";
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { decryptOptional } from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import {
  callQueueSkips,
  calls,
  contacts,
  leadScores,
  leads,
  memberships,
  pipelineStages,
  tasks,
  tenantSettings,
  users,
} from "@/server/db/schema";
import { ValidationError } from "@/server/ops/errors";
import { callStatsScope, listedInCallStats, type PolicySubject } from "@/server/policy";
import { CALL_OUTCOMES, UNREACHED_OUTCOMES } from "@/lib/followup-options";
import {
  CALLBACK_PRESETS,
  QUEUE_BUCKETS,
  SKIP_REASONS,
  callbackAt,
  skipUntil,
  type QueueBucket,
} from "@/lib/call-queue";
import { istDayStart, parseIstLocal } from "@/lib/ist";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import { callingMode, logCallOutcome, setTaskDone } from "./followups";
import { F, getVisibleLead, phoneView, type PhoneView } from "./leads";

type Subject = PolicySubject & { tenantId: string };

const UNREACHED = sql.join(
  UNREACHED_OUTCOMES.map((o) => sql`${o}::call_outcome`),
  sql`, `,
);

export type QueueSettings = { retryMinutes: number; maxTries: number; quietDays: number };

export async function queueSettings(tx: Tx): Promise<QueueSettings> {
  const s = (
    await tx
      .select({
        retryMinutes: tenantSettings.queueRetryMinutes,
        maxTries: tenantSettings.queueMaxTries,
        quietDays: tenantSettings.queueQuietDays,
      })
      .from(tenantSettings)
      .limit(1)
  )[0];
  return s ?? { retryMinutes: 120, maxTries: 3, quietDays: 7 };
}

type QueueRow = {
  id: string;
  bucket: QueueBucket;
  callback_at: Date | null;
  last_call_at: Date | null;
  last_outcome: string | null;
  tries: number;
};

/**
 * The caller's queue: their own open leads that have a mobile number, in this order:
 * 1. call-backs they owe that are due now (oldest first);
 * 2. new leads nobody has spoken to yet (most urgent first-response first);
 * 3. unanswered leads to try again, once the firm's gap has passed, up to the firm's tries;
 * 4. quiet leads with no plan (no open task) and no touch for the firm's quiet days (hottest first).
 * A lead with a later call-back, a wrong number, "not interested", a call in the last gap, or set
 * aside by this caller stays out. Everything is read under RLS and the caller's own ownership.
 */
export async function queueRows(tx: Tx, ctx: Subject, now: Date, limit: number) {
  const s = await queueSettings(tx);
  const me = sql`${ctx.userId}::uuid`;
  const gapStart = new Date(now.getTime() - s.retryMinutes * 60_000);
  const quietStart = new Date(now.getTime() - s.quietDays * 86_400_000);
  // MATERIALIZED: work out each lead's call-back, tasks and tries once. Inlined, Postgres copies
  // these sub-queries into every CASE branch and the ORDER BY (3-5 s for a 30k-lead firm).
  const rows = (await tx.execute(sql`
    WITH c AS MATERIALIZED (
      SELECT l.id, l.created_at, l.last_activity_at, l.first_responded_at, l.first_response_due_at,
        ls.score,
        (SELECT min(t.due_at) FROM tasks t
          WHERE t.lead_id = l.id AND t.done_at IS NULL AND t.kind = 'call' AND t.assignee_id = ${me}
        ) AS callback_at,
        EXISTS (SELECT 1 FROM tasks t WHERE t.lead_id = l.id AND t.done_at IS NULL) AS has_task,
        lc.outcome AS last_outcome, lc.started_at AS last_call_at,
        (SELECT count(*)::int FROM calls c2
          WHERE c2.lead_id = l.id AND c2.outcome IN (${UNREACHED})
            AND c2.started_at > coalesce((SELECT max(c3.started_at) FROM calls c3
              WHERE c3.lead_id = l.id AND c3.outcome IS NOT NULL AND c3.outcome NOT IN (${UNREACHED})),
              '-infinity'::timestamptz)
        ) AS tries
      FROM leads l
      JOIN pipeline_stages ps ON ps.id = l.stage_id AND ps.category = 'open'
      JOIN contacts ct ON ct.id = l.contact_id AND ct.phone_enc IS NOT NULL AND ct.anonymized_at IS NULL
      LEFT JOIN LATERAL (SELECT c.outcome, c.started_at FROM calls c WHERE c.lead_id = l.id
        ORDER BY c.started_at DESC LIMIT 1) lc ON true
      LEFT JOIN lead_scores ls ON ls.lead_id = l.id
      WHERE l.deleted_at IS NULL AND l.owner_id = ${me}
        AND NOT EXISTS (SELECT 1 FROM call_queue_skips k
          WHERE k.lead_id = l.id AND k.user_id = ${me} AND k.until > ${now})
    ), b AS (
      SELECT *, CASE
        WHEN callback_at IS NOT NULL AND callback_at <= ${now} THEN 'callback'
        WHEN callback_at IS NOT NULL THEN NULL
        WHEN last_outcome IN ('wrong_number', 'not_interested') THEN NULL
        WHEN last_call_at IS NOT NULL AND last_call_at > ${gapStart} THEN NULL
        WHEN last_call_at IS NULL AND first_responded_at IS NULL THEN 'new'
        WHEN last_outcome IN (${UNREACHED}) AND tries < ${s.maxTries} THEN 'retry'
        WHEN last_activity_at < ${quietStart} AND NOT has_task THEN 'quiet'
      END AS bucket
      FROM c
    )
    SELECT id, bucket, callback_at, last_call_at, last_outcome::text, tries,
      count(*) OVER (PARTITION BY bucket)::int AS in_bucket
    FROM b WHERE bucket IS NOT NULL
    ORDER BY array_position(ARRAY['callback','new','retry','quiet'], bucket),
      CASE WHEN bucket = 'callback' THEN callback_at END ASC,
      CASE WHEN bucket = 'new' THEN coalesce(first_response_due_at, created_at) END ASC,
      CASE WHEN bucket = 'retry' THEN last_call_at END ASC,
      CASE WHEN bucket = 'quiet' THEN score END DESC NULLS LAST,
      last_activity_at ASC, id
    LIMIT ${limit}
  `)) as unknown as
    | { rows?: (QueueRow & { in_bucket: number })[] }
    | (QueueRow & {
        in_bucket: number;
      })[];
  const list = Array.isArray(rows) ? rows : (rows.rows ?? []);
  const counts = Object.fromEntries(QUEUE_BUCKETS.map((b) => [b, 0])) as Record<
    QueueBucket,
    number
  >;
  for (const r of list) counts[r.bucket] = r.in_bucket;
  return {
    settings: s,
    counts,
    rows: list.map((r) => ({
      ...r,
      callback_at: r.callback_at ? new Date(r.callback_at) : null,
      last_call_at: r.last_call_at ? new Date(r.last_call_at) : null,
    })),
  };
}

export type QueueLead = {
  id: string;
  name: string;
  phone: PhoneView | null;
  bucket: QueueBucket;
  /** For a call-back: when it was due. For a retry: the try this is and the firm's limit. */
  callbackAt: Date | null;
  lastCallAt: Date | null;
  lastOutcome: string | null;
  tryNo: number;
  stage: { name: string; tone: string };
  source: string;
  subSource: string | null;
  budgetMinPaise: bigint | null;
  budgetMaxPaise: bigint | null;
  bhk: number[];
  localities: string[];
  purpose: string;
  createdAt: Date;
  lastActivityAt: Date;
  score: { score: number; band: string } | null;
};

/** The next lead to call, what is waiting, and the caller's numbers today. */
/** The caller's queue: who to call now and who is up next. */
export async function myQueue(tx: Tx, ctx: Subject, now: Date) {
  const q = await queueRows(tx, ctx, now, 400);
  const total = Object.values(q.counts).reduce((a, b) => a + b, 0);
  const top = q.rows[0];
  let lead: QueueLead | null = null;
  if (top) {
    const r = (
      await tx
        .select({
          id: leads.id,
          name: contacts.name,
          phoneEnc: contacts.phoneEnc,
          stageName: pipelineStages.name,
          stageTone: pipelineStages.tone,
          source: leads.source,
          subSource: leads.subSource,
          budgetMinPaise: leads.budgetMinPaise,
          budgetMaxPaise: leads.budgetMaxPaise,
          bhk: leads.bhk,
          localities: leads.localities,
          purpose: leads.purpose,
          createdAt: leads.createdAt,
          lastActivityAt: leads.lastActivityAt,
          score: leadScores.score,
          band: leadScores.band,
        })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
        .leftJoin(leadScores, eq(leadScores.leadId, leads.id))
        .where(and(eq(leads.id, top.id), eq(leads.ownerId, ctx.userId), isNull(leads.deletedAt)))
    )[0];
    if (r)
      lead = {
        id: r.id,
        name: r.name,
        phone: phoneView(ctx, await decryptOptional(tx, ctx.tenantId, F.phone, r.phoneEnc)),
        bucket: top.bucket,
        callbackAt: top.callback_at,
        lastCallAt: top.last_call_at,
        lastOutcome: top.last_outcome,
        tryNo: top.tries + 1,
        stage: { name: r.stageName, tone: r.stageTone },
        source: r.source,
        subSource: r.subSource,
        budgetMinPaise: r.budgetMinPaise,
        budgetMaxPaise: r.budgetMaxPaise,
        bhk: r.bhk ?? [],
        localities: r.localities ?? [],
        purpose: r.purpose,
        createdAt: r.createdAt,
        lastActivityAt: r.lastActivityAt,
        score: r.score !== null && r.band ? { score: r.score, band: r.band } : null,
      };
  }
  // Up next: the following few names, so the caller can see what is coming.
  const nextIds = q.rows.slice(1, 6).map((r) => r.id);
  const nextNames = nextIds.length
    ? await tx
        .select({ id: leads.id, name: contacts.name })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .where(inArray(leads.id, nextIds))
    : [];
  const upNext = q.rows.slice(1, 6).map((r) => ({
    id: r.id,
    bucket: r.bucket,
    name: nextNames.find((n) => n.id === r.id)?.name ?? "",
  }));
  return { lead, counts: q.counts, total, upNext, settings: q.settings };
}

/**
 * The figures beside the queue: how many leads the caller skipped, the firm's calling mode and
 * today's call stats. Independent of the queue, so the page reads them side by side with it.
 */
export async function queueSide(tx: Tx, ctx: Subject, now: Date) {
  const skipped = (
    await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(callQueueSkips)
      .where(and(eq(callQueueSkips.userId, ctx.userId), sql`${callQueueSkips.until} > ${now}`))
  )[0]!.n;
  return {
    skipped,
    mode: await callingMode(tx, ctx.tenantId),
    today: (await callStats(tx, ctx, now, "me"))[0] ?? emptyStats(ctx.userId, ""),
  };
}

// ---- Logging and skipping -------------------------------------------------------------------------

export const queueLogInput = z
  .object({
    leadId: z.uuid(),
    callId: z.uuid().nullable().default(null),
    outcome: z.enum(CALL_OUTCOMES),
    note: freeText(1000).nullable().default(null),
    durationMinutes: z.coerce.number().int().min(0).max(240).nullable().default(null),
    callback: z
      .union([z.object({ preset: z.enum(CALLBACK_PRESETS) }), z.object({ at: z.string().max(20) })])
      .nullable()
      .default(null),
  })
  .superRefine((v, c) => {
    if (v.outcome === "call_back" && !v.callback)
      c.addIssue({ code: "custom", path: ["callback"], message: "Pick when to call back." });
  });

/**
 * Log a call from the queue: records the outcome (as on the lead page), closes the call-backs that
 * brought the lead here, books the next call-back when asked, and clears any skip.
 */
export async function logFromQueue(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof queueLogInput>,
  now: Date,
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  let dueAt: Date | null = null;
  if (input.callback) {
    dueAt =
      "preset" in input.callback
        ? parseIstLocal(callbackAt(now, input.callback.preset))
        : parseIstLocal(input.callback.at);
    if (
      !dueAt ||
      dueAt.getTime() <= now.getTime() ||
      dueAt.getTime() > now.getTime() + 60 * 86_400_000
    )
      throw new ValidationError("Pick a call-back time in the next 60 days.", {
        callback: ["Pick a call-back time in the next 60 days."],
      });
  }
  const due = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.leadId, lead.id),
        eq(tasks.assigneeId, ctx.userId),
        eq(tasks.kind, "call"),
        isNull(tasks.doneAt),
        lte(tasks.dueAt, now),
      ),
    );
  for (const t of due) await setTaskDone(tx, ctx, actor, t.id, true);
  const r = await logCallOutcome(tx, ctx, actor, {
    callId: input.callId,
    leadId: lead.id,
    outcome: input.outcome,
    note: input.note,
    durationMinutes: input.durationMinutes,
    followUp: dueAt ? { dueAt, title: "Call back" } : null,
  });
  await tx
    .delete(callQueueSkips)
    .where(and(eq(callQueueSkips.leadId, lead.id), eq(callQueueSkips.userId, ctx.userId)));
  return { ...r, closedCallbacks: due.length };
}

export const queueSkipInput = z.object({ leadId: z.uuid(), reason: z.enum(SKIP_REASONS) });

/** Set a lead aside for a few hours or until tomorrow morning (this caller only). */
export async function skipLead(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof queueSkipInput>,
  now: Date,
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  if (lead.ownerId !== ctx.userId)
    throw new ValidationError("Only leads you own are in your queue.");
  const until = skipUntil(now, input.reason);
  await tx
    .insert(callQueueSkips)
    .values({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      leadId: lead.id,
      userId: ctx.userId,
      until,
      reason: input.reason,
    })
    .onConflictDoUpdate({
      target: [callQueueSkips.tenantId, callQueueSkips.leadId, callQueueSkips.userId],
      set: { until, reason: input.reason, createdAt: now },
    });
  await record(tx, actor, {
    action: "call_queue.skip",
    entityType: "lead",
    entityId: lead.id,
    after: { reason: input.reason, until: until.toISOString() },
  });
  return { until };
}

/** Bring back everything this caller set aside. */
export async function clearSkips(tx: Tx, ctx: Subject, actor: AuditActor) {
  const gone = await tx
    .delete(callQueueSkips)
    .where(eq(callQueueSkips.userId, ctx.userId))
    .returning({ id: callQueueSkips.id });
  if (gone.length)
    await record(tx, actor, {
      action: "call_queue.unskip",
      entityType: "user",
      entityId: ctx.userId,
      after: { count: gone.length },
    });
  return { count: gone.length };
}

// ---- Numbers --------------------------------------------------------------------------------------

export type CallStats = {
  userId: string;
  name: string;
  calls: number;
  reached: number;
  interested: number;
  visits: number;
  callbacks: number;
  talkMinutes: number;
  lastCallAt: Date | null;
};

const emptyStats = (userId: string, name: string): CallStats => ({
  userId,
  name,
  calls: 0,
  reached: 0,
  interested: 0,
  visits: 0,
  callbacks: 0,
  talkMinutes: 0,
  lastCallAt: null,
});

/**
 * Calls made today (IST) per person: dialled, spoke to someone, interested, visits planned,
 * call-backs booked and talk time. "me" = just the caller; "team" = everyone whose numbers the
 * caller may see (policy.callStatsScope), including people who made no calls yet.
 */
export async function callStats(tx: Tx, ctx: Subject, now: Date, who: "me" | "team") {
  const from = istDayStart(now);
  const scope =
    who === "me" ? eq(memberships.userId, ctx.userId) : callStatsScope(ctx, memberships.userId);
  const people = await tx
    .select({ userId: memberships.userId, name: users.name, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(scope, eq(memberships.status, "active")))
    .orderBy(asc(users.name));
  const ids = people.map((p) => p.userId);
  if (!ids.length) return [];
  const rows = await tx
    .select({
      userId: calls.userId,
      calls: sql<number>`count(*)::int`,
      reached: sql<number>`count(*) FILTER (WHERE ${calls.outcome} IS NOT NULL AND ${calls.outcome} NOT IN (${UNREACHED}))::int`,
      interested: sql<number>`count(*) FILTER (WHERE ${calls.outcome} IN ('interested', 'visit_planned'))::int`,
      visits: sql<number>`count(*) FILTER (WHERE ${calls.outcome} = 'visit_planned')::int`,
      callbacks: sql<number>`count(*) FILTER (WHERE ${calls.outcome} = 'call_back')::int`,
      talk: sql<number>`coalesce(sum(${calls.durationSeconds}), 0)::int`,
      last: sql<Date | null>`max(${calls.startedAt})`,
    })
    .from(calls)
    .where(and(inArray(calls.userId, ids), gte(calls.startedAt, from)))
    .groupBy(calls.userId);
  const team = people.filter(
    (p) => who === "me" || listedInCallStats(p.role) || rows.some((r) => r.userId === p.userId),
  );
  return team
    .map((p): CallStats => {
      const r = rows.find((x) => x.userId === p.userId);
      if (!r) return emptyStats(p.userId, p.name);
      return {
        userId: p.userId,
        name: p.name,
        calls: r.calls,
        reached: r.reached,
        interested: r.interested,
        visits: r.visits,
        callbacks: r.callbacks,
        talkMinutes: Math.round(r.talk / 60),
        lastCallAt: r.last ? new Date(r.last) : null,
      };
    })
    .sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
}

// ---- Settings -------------------------------------------------------------------------------------

export const queueSettingsInput = z.object({
  retryMinutes: z.coerce.number().int().min(15).max(1440),
  maxTries: z.coerce.number().int().min(1).max(10),
  quietDays: z.coerce.number().int().min(1).max(90),
});

export async function saveQueueSettings(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof queueSettingsInput>,
) {
  const before = await queueSettings(tx);
  const set = {
    queueRetryMinutes: input.retryMinutes,
    queueMaxTries: input.maxTries,
    queueQuietDays: input.quietDays,
  };
  await tx
    .insert(tenantSettings)
    .values({ tenantId: ctx.tenantId, ...set })
    .onConflictDoUpdate({ target: tenantSettings.tenantId, set });
  await record(tx, actor, {
    action: "settings.call_queue",
    entityType: "tenant_settings",
    entityId: ctx.tenantId,
    before,
    after: input,
  });
  return input;
}
