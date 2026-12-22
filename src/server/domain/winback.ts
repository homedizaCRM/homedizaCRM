import "server-only";
import { and, asc, count, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import {
  bookings,
  contacts,
  leads,
  pipelineStages,
  tasks,
  tenantSettings,
  users,
  winbacks,
} from "@/server/db/schema";
import { ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import { financialYear, formatBhk, formatBudget } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import {
  CHECKIN_QUIET_DAYS,
  DEFAULT_WINBACK_DAYS,
  DEFAULT_WINBACK_SKIP,
  LOST_REASONS,
  SNOOZE_DAYS,
  WINBACK_AFTER_DAYS,
  WINBACK_MAX_AGE_DAYS,
  type LostReason,
  type WinbackDecision,
} from "@/lib/winback";
import { memberSubjects } from "./digest";
import { hasWhatsappConsent, queueMessage, sendMessageInput } from "./followups";
import { addActivity, getVisibleLead, leadVisible } from "./leads";
import { matchesForLead } from "./matching";
import { notify } from "./notifications";

/**
 * M36 win-back. A lost lead comes back on "Worth another try" once it has been lost for the firm's
 * number of days (90 by default), unless its reason is one the firm skips (bought elsewhere, not
 * interested) or someone already decided: reopened, checked in on WhatsApp (quiet for 30 days),
 * snoozed, or dropped. Decisions belong to one loss, so a lead lost again starts afresh.
 */

type Ctx = PolicySubject & { tenantId: string };
const DAY = 86_400_000;

export async function winbackSettings(tx: Tx) {
  const [s] = await tx
    .select({
      enabled: tenantSettings.winbackEnabled,
      afterDays: tenantSettings.winbackAfterDays,
      skip: tenantSettings.winbackSkip,
    })
    .from(tenantSettings)
    .limit(1);
  return {
    enabled: s?.enabled ?? true,
    afterDays: s?.afterDays ?? DEFAULT_WINBACK_DAYS,
    skip: (s?.skip ?? DEFAULT_WINBACK_SKIP) as LostReason[],
  };
}

/** The leads that are due, in the caller's scope (SQL filter; callers add ordering and limits). */
async function dueFilter(tx: Tx, ctx: PolicySubject, now: Date) {
  const s = await winbackSettings(tx);
  if (!s.enabled) return { s, where: null };
  const dueBefore = new Date(now.getTime() - s.afterDays * DAY);
  const notBefore = new Date(now.getTime() - WINBACK_MAX_AGE_DAYS * DAY);
  const where = and(
    eq(pipelineStages.category, "lost"),
    isNull(leads.deletedAt),
    isNull(leads.mergedIntoId),
    isNull(contacts.anonymizedAt),
    sql`${leads.closedAt} <= ${dueBefore.toISOString()}::timestamptz`,
    sql`${leads.closedAt} >= ${notBefore.toISOString()}::timestamptz`,
    s.skip.length
      ? sql`(${leads.lostReasonCode} IS NULL OR ${leads.lostReasonCode} NOT IN (${sql.join(
          s.skip.map((r) => sql`${r}`),
          sql`, `,
        )}))`
      : undefined,
    sql`NOT EXISTS (
      SELECT 1 FROM winbacks w
      WHERE w.lead_id = ${leads.id} AND w.lost_at = ${leads.closedAt}
        AND (w.decision IN ('reopened', 'dropped')
             OR w.quiet_until > ${now.toISOString()}::timestamptz))`,
    leadVisible(ctx),
  );
  return { s, where };
}

/** How many lost leads are worth another try (Today card, Leads link). */
export async function winbackCount(tx: Tx, ctx: PolicySubject, now = new Date()) {
  const { where } = await dueFilter(tx, ctx, now);
  if (!where) return 0;
  const [r] = await tx
    .select({ n: count() })
    .from(leads)
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(where);
  return r?.n ?? 0;
}

const PAGE = 20;

/** The list: most recently due first, with what fits them now and what is new since. */
export async function winbackList(tx: Tx, ctx: Ctx, now = new Date()) {
  const { s, where } = await dueFilter(tx, ctx, now);
  const tally = await winbackTally(tx, ctx, now);
  if (!where) return { settings: s, items: [], total: 0, tally };
  const rows = await tx
    .select({
      id: leads.id,
      contactId: leads.contactId,
      name: contacts.name,
      closedAt: leads.closedAt,
      reason: leads.lostReasonCode,
      note: leads.lostReason,
      ownerId: leads.ownerId,
      ownerName: users.name,
      purpose: leads.purpose,
      budgetMinPaise: leads.budgetMinPaise,
      budgetMaxPaise: leads.budgetMaxPaise,
      bhk: leads.bhk,
      localities: leads.localities,
    })
    .from(leads)
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(users, eq(users.id, leads.ownerId))
    .where(where)
    .orderBy(desc(leads.closedAt))
    .limit(PAGE);
  const total = rows.length < PAGE ? rows.length : await winbackCount(tx, ctx, now);
  const items = [];
  for (const r of rows) {
    const m = await matchesForLead(tx, ctx, r.id, now);
    const lostAt = r.closedAt!;
    const fresh = m.units.filter((u) => u.createdAt > lostAt);
    items.push({
      id: r.id,
      name: r.name,
      lostAt,
      daysLost: Math.floor((now.getTime() - lostAt.getTime()) / DAY),
      reason: r.reason,
      note: r.note,
      ownerName: r.ownerName,
      wanted: [
        r.bhk.length ? formatBhk(r.bhk) : null,
        r.budgetMinPaise || r.budgetMaxPaise
          ? formatBudget(r.budgetMinPaise, r.budgetMaxPaise, r.purpose)
          : null,
        r.localities.slice(0, 2).join(", ") || null,
      ].filter((x): x is string => !!x),
      matches: m.units.length,
      newMatches: fresh.length,
      // New ones first: they are the reason to call.
      topUnits: [...fresh, ...m.units.filter((u) => !(u.createdAt > lostAt))]
        .slice(0, 2)
        .map((u) => ({
          id: u.id,
          label: [u.projectName ?? u.society, u.towerName, u.unitNumber]
            .filter(Boolean)
            .join(" · "),
          pricePaise: r.purpose === "rent" ? u.rentPaise : u.pricePaise,
          isNew: u.createdAt > lostAt,
        })),
      canWhatsapp: await hasWhatsappConsent(tx, r.contactId),
    });
  }
  return { settings: s, items, total, tally };
}
export type WinbackList = Awaited<ReturnType<typeof winbackList>>;

/** This financial year: lost leads reopened from the list, and how many of those have booked. */
export async function winbackTally(tx: Tx, ctx: PolicySubject, now = new Date()) {
  const fy = financialYear(now);
  const fyStart = new Date(`${fy.slice(0, 4)}-04-01T00:00:00+05:30`);
  const reopened = await tx
    .selectDistinct({ leadId: winbacks.leadId })
    .from(winbacks)
    .innerJoin(leads, eq(leads.id, winbacks.leadId))
    .where(
      and(
        eq(winbacks.decision, "reopened"),
        gte(winbacks.decidedAt, fyStart),
        isNull(leads.deletedAt),
        leadVisible(ctx),
      ),
    );
  const ids = reopened.map((r) => r.leadId);
  const booked = ids.length
    ? await tx
        .select({ leadId: bookings.leadId, value: bookings.agreementValuePaise })
        .from(bookings)
        .where(and(inArray(bookings.leadId, ids), isNull(bookings.cancelledAt)))
    : [];
  return {
    fy,
    reopened: ids.length,
    booked: new Set(booked.map((b) => b.leadId)).size,
    valuePaise: booked.reduce((a, b) => a + b.value, 0n),
  };
}

// ---- Decisions ---------------------------------------------------------------------------------------

/** The lead, in scope and lost; anything else reads as "someone already dealt with it". */
async function lostLead(tx: Tx, ctx: Ctx, leadId: string) {
  const l = await getVisibleLead(tx, ctx, leadId);
  const [st] = await tx
    .select({ category: pipelineStages.category, name: pipelineStages.name })
    .from(pipelineStages)
    .where(eq(pipelineStages.id, l.stageId));
  if (st?.category !== "lost" || !l.closedAt)
    throw new ValidationError("This lead is not lost any more.");
  return { lead: l, stageName: st.name, lostAt: l.closedAt };
}

async function decide(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  leadId: string,
  lostAt: Date,
  decision: WinbackDecision,
  quietUntil: Date | null,
  extra: Record<string, unknown> = {},
) {
  await tx.insert(winbacks).values({
    id: uuidv7(),
    tenantId: ctx.tenantId,
    leadId,
    // Copied in the database: closed_at has microseconds that a JS Date would drop.
    lostAt: sql`(SELECT closed_at FROM leads WHERE id = ${leadId}::uuid)`,
    decision,
    quietUntil,
    decidedBy: ctx.userId,
  });
  await addActivity(
    tx,
    ctx.tenantId,
    leadId,
    ctx.userId,
    "winback",
    { decision, ...(quietUntil ? { until: quietUntil.toISOString() } : {}) },
    false,
    decision === "reopened",
  );
  await record(tx, actor, {
    action: `lead.winback.${decision}`,
    entityType: "lead",
    entityId: leadId,
    after: { decision, quietUntil: quietUntil?.toISOString() ?? null, ...extra },
  });
}

/**
 * Reopen: back to the pipeline's first open stage, with the owner kept when they can still work
 * it (else the caller), and a call-back follow-up for tomorrow 11 am IST.
 */
export async function reopenLead(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  leadId: string,
  now = new Date(),
) {
  const { lead, stageName, lostAt } = await lostLead(tx, ctx, leadId);
  const [first] = await tx
    .select({ id: pipelineStages.id, name: pipelineStages.name })
    .from(pipelineStages)
    .where(and(eq(pipelineStages.pipelineId, lead.pipelineId), eq(pipelineStages.category, "open")))
    .orderBy(asc(pipelineStages.position))
    .limit(1);
  if (!first) throw new ValidationError("This pipeline has no open stage.");
  const members = await memberSubjects(tx);
  const owner = members.find(
    (m) => m.subject.userId === lead.ownerId && can(m.subject, "lead.update"),
  );
  const ownerId = owner ? owner.subject.userId : ctx.userId;
  // Recorded first, while the lead still carries the loss it answers.
  await decide(tx, ctx, actor, lead.id, lostAt, "reopened", null, {
    lostReason: lead.lostReasonCode,
    stageId: first.id,
    ownerId,
  });
  await tx
    .update(leads)
    .set({
      stageId: first.id,
      stageChangedAt: now,
      closedAt: null,
      lostReason: null,
      lostReasonCode: null,
      ownerId,
    })
    .where(eq(leads.id, lead.id));
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "stage_changed", {
    from: stageName,
    to: first.name,
    winback: true,
  });
  // Tomorrow, 11:00 IST.
  const ist = new Date(now.getTime() + 5.5 * 3_600_000 + DAY);
  const due = new Date(`${ist.toISOString().slice(0, 10)}T11:00:00+05:30`);
  await tx.insert(tasks).values({
    id: uuidv7(),
    tenantId: ctx.tenantId,
    leadId: lead.id,
    assigneeId: ownerId,
    createdBy: ctx.userId,
    kind: "call",
    title: "Call back: worth another try",
    dueAt: due,
  });
  if (ownerId !== ctx.userId)
    await notify(tx, ctx.tenantId, [ownerId], "winback", lead.id, { by: ctx.userId });
  return { leadId: lead.id, stage: first.name };
}

export const checkInInput = sendMessageInput.pick({ leadId: true, templateId: true, custom: true });

/** A WhatsApp check-in; the lead stays lost and is quiet for 30 days. Returns the message id. */
export async function checkInLead(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof checkInInput>,
  now = new Date(),
) {
  const { lostAt } = await lostLead(tx, ctx, input.leadId);
  const { id } = await queueMessage(tx, ctx, actor, { ...input, visitId: null });
  await decide(
    tx,
    ctx,
    actor,
    input.leadId,
    lostAt,
    "checked_in",
    new Date(now.getTime() + CHECKIN_QUIET_DAYS * DAY),
    { messageId: id },
  );
  return { messageId: id };
}

export const snoozeInput = z.object({
  leadId: z.uuid(),
  days: z.literal(SNOOZE_DAYS),
});

export async function snoozeLead(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof snoozeInput>,
  now = new Date(),
) {
  const { lostAt } = await lostLead(tx, ctx, input.leadId);
  const until = new Date(now.getTime() + input.days * DAY);
  await decide(tx, ctx, actor, input.leadId, lostAt, "snoozed", until);
  return { until };
}

export async function dropLead(tx: Tx, ctx: Ctx, actor: AuditActor, leadId: string) {
  const { lostAt } = await lostLead(tx, ctx, leadId);
  await decide(tx, ctx, actor, leadId, lostAt, "dropped", null);
  return { leadId };
}

// ---- Settings ----------------------------------------------------------------------------------------

export const winbackSettingsInput = z.object({
  enabled: z.boolean(),
  afterDays: z.literal(WINBACK_AFTER_DAYS),
  skip: z.array(z.enum(LOST_REASONS)).max(LOST_REASONS.length),
});

export async function setWinbackSettings(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  input: z.output<typeof winbackSettingsInput>,
) {
  const before = await winbackSettings(tx);
  const next = {
    winbackEnabled: input.enabled,
    winbackAfterDays: input.afterDays,
    winbackSkip: [...new Set(input.skip)],
  };
  await tx
    .insert(tenantSettings)
    .values({ tenantId, ...next })
    .onConflictDoUpdate({ target: tenantSettings.tenantId, set: next });
  await record(tx, actor, {
    action: "settings.update",
    entityType: "tenant_settings",
    entityId: tenantId,
    before: { winback: before },
    after: {
      winback: { enabled: input.enabled, afterDays: input.afterDays, skip: next.winbackSkip },
    },
  });
  return { ok: true };
}
