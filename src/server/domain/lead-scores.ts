import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/server/db/client";
import {
  activities,
  contacts,
  leads,
  leadScores,
  messages,
  pipelineStages,
  quotes,
  siteVisits,
  users,
} from "@/server/db/schema";
import { leadScope, type PolicySubject } from "@/server/policy";
import {
  COOLED_WINDOW_DAYS,
  RESCORE_AFTER_HOURS,
  scoreLead,
  type ScoreBand,
  type ScoreSignals,
} from "@/lib/lead-score";
import { notify } from "./notifications";

const DAY = 86_400_000;
const BATCH = 200;

/** Everything the scorer needs for a batch of leads, in a handful of queries. */
async function signalsFor(tx: Tx, leadIds: string[], now: Date) {
  const out = new Map<string, ScoreSignals>();
  if (!leadIds.length) return out;
  const rows = await tx
    .select({
      id: leads.id,
      category: pipelineStages.category,
      pipelineId: leads.pipelineId,
      position: pipelineStages.position,
      tags: leads.tags,
      budgetMax: leads.budgetMaxPaise,
      budgetMin: leads.budgetMinPaise,
      bhk: leads.bhk,
      types: leads.propertyTypes,
      localities: leads.localities,
      lastActivityAt: leads.lastActivityAt,
      deletedAt: leads.deletedAt,
      mergedIntoId: leads.mergedIntoId,
    })
    .from(leads)
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(inArray(leads.id, leadIds));
  const open = rows.filter((r) => r.category === "open" && !r.deletedAt && !r.mergedIntoId);
  if (!open.length) return out;
  const ids = open.map((r) => r.id);
  const pipelines = [...new Set(open.map((r) => r.pipelineId))];
  const stageRows = await tx
    .select({ pipelineId: pipelineStages.pipelineId, position: pipelineStages.position })
    .from(pipelineStages)
    .where(and(inArray(pipelineStages.pipelineId, pipelines), eq(pipelineStages.category, "open")))
    .orderBy(asc(pipelineStages.position));
  const stagesOf = new Map<string, number[]>();
  for (const s of stageRows)
    stagesOf.set(s.pipelineId, [...(stagesOf.get(s.pipelineId) ?? []), s.position]);

  const since = (days: number) => new Date(now.getTime() - days * DAY);
  const calls = await tx
    .selectDistinctOn([activities.leadId], {
      leadId: activities.leadId,
      outcome: sql<string | null>`${activities.data}->>'outcome'`,
      at: activities.createdAt,
    })
    .from(activities)
    .where(
      and(
        inArray(activities.leadId, ids),
        eq(activities.kind, "call"),
        gte(activities.createdAt, since(30)),
      ),
    )
    .orderBy(activities.leadId, desc(activities.createdAt));
  const reEnquiries = await tx
    .select({ leadId: activities.leadId, at: sql<Date>`max(${activities.createdAt})` })
    .from(activities)
    .where(
      and(
        inArray(activities.leadId, ids),
        eq(activities.kind, "re_enquiry"),
        gte(activities.createdAt, since(30)),
      ),
    )
    .groupBy(activities.leadId);
  const upcoming = await tx
    .selectDistinct({ leadId: siteVisits.leadId })
    .from(siteVisits)
    .where(
      and(
        inArray(siteVisits.leadId, ids),
        inArray(siteVisits.status, ["scheduled", "confirmed"]),
        gte(siteVisits.scheduledAt, since(1)),
      ),
    );
  const done = await tx
    .selectDistinctOn([siteVisits.leadId], {
      leadId: siteVisits.leadId,
      interest: siteVisits.interest,
      at: sql<Date>`coalesce(${siteVisits.completedAt}, ${siteVisits.scheduledAt})`,
    })
    .from(siteVisits)
    .where(
      and(
        inArray(siteVisits.leadId, ids),
        eq(siteVisits.status, "done"),
        gte(siteVisits.scheduledAt, since(45)),
      ),
    )
    .orderBy(siteVisits.leadId, desc(siteVisits.scheduledAt));
  const quoteRows = await tx
    .select({
      leadId: quotes.leadId,
      viewed: sql<Date | null>`max(${quotes.lastViewedAt})`,
      made: sql<Date | null>`max(${quotes.createdAt})`,
    })
    .from(quotes)
    .where(and(inArray(quotes.leadId, ids), ne(quotes.status, "withdrawn")))
    .groupBy(quotes.leadId);
  const reads = await tx
    .select({ leadId: messages.leadId, at: sql<Date | null>`max(${messages.readAt})` })
    .from(messages)
    .where(and(inArray(messages.leadId, ids), gte(messages.readAt, since(14))))
    .groupBy(messages.leadId);

  const by = <T extends { leadId: string }>(xs: T[]) => new Map(xs.map((x) => [x.leadId, x]));
  const callBy = by(calls);
  const reBy = by(reEnquiries);
  const upBy = new Set(upcoming.map((u) => u.leadId));
  const doneBy = by(done);
  const quoteBy = by(quoteRows);
  const readBy = by(reads);
  const date = (d: Date | string | null | undefined) => (d ? new Date(d) : null);
  for (const r of open) {
    const positions = stagesOf.get(r.pipelineId) ?? [];
    const v = doneBy.get(r.id);
    const q = quoteBy.get(r.id);
    out.set(r.id, {
      stageIndex: Math.max(0, positions.indexOf(r.position)),
      openStages: positions.length,
      lastCallOutcome: callBy.get(r.id)?.outcome ?? null,
      lastCallAt: date(callBy.get(r.id)?.at),
      upcomingVisit: upBy.has(r.id),
      lastVisitInterest: v?.interest ?? null,
      lastVisitAt: date(v?.at),
      quoteViewedAt: date(q?.viewed),
      quoteMadeAt: date(q?.made),
      reEnquiryAt: date(reBy.get(r.id)?.at),
      whatsappReadAt: date(readBy.get(r.id)?.at),
      tags: r.tags,
      hasBudget: r.budgetMax !== null || r.budgetMin !== null,
      hasSize: r.bhk.length > 0 || r.types.length > 0,
      hasPlace: r.localities.length > 0,
      lastActivityAt: r.lastActivityAt,
    });
  }
  return out;
}

export type ScoreChange = { leadId: string; from: ScoreBand | null; to: ScoreBand | null };

/**
 * Score these leads now. Open leads get a row (inserted or updated); won, lost, deleted or merged
 * leads lose theirs. Returns the band changes.
 */
export async function rescoreLeads(
  tx: Tx,
  tenantId: string,
  leadIds: string[],
  now = new Date(),
): Promise<ScoreChange[]> {
  const changes: ScoreChange[] = [];
  for (let i = 0; i < leadIds.length; i += BATCH) {
    const ids = leadIds.slice(i, i + BATCH);
    const [signals, before] = await Promise.all([
      signalsFor(tx, ids, now),
      tx
        .select({ leadId: leadScores.leadId, band: leadScores.band })
        .from(leadScores)
        .where(inArray(leadScores.leadId, ids)),
    ]);
    const prev = new Map(before.map((b) => [b.leadId, b.band]));
    const gone = ids.filter((id) => prev.has(id) && !signals.has(id));
    if (gone.length) {
      await tx.delete(leadScores).where(inArray(leadScores.leadId, gone));
      for (const id of gone) changes.push({ leadId: id, from: prev.get(id)!, to: null });
    }
    for (const [leadId, s] of signals) {
      const { score, band, factors } = scoreLead(s, now);
      const from = prev.get(leadId) ?? null;
      const becameHot = band === "hot" && from !== "hot";
      const cooled = from === "hot" && band !== "hot";
      await tx
        .insert(leadScores)
        .values({
          tenantId,
          leadId,
          score,
          band,
          factors,
          scoredAt: now,
          hotAt: band === "hot" ? now : null,
        })
        .onConflictDoUpdate({
          target: [leadScores.tenantId, leadScores.leadId],
          set: {
            score,
            band,
            factors,
            scoredAt: now,
            ...(becameHot ? { hotAt: now } : {}),
            ...(cooled ? { cooledAt: now } : {}),
          },
        });
      if (from !== band) changes.push({ leadId, from, to: band });
    }
  }
  return changes;
}

/**
 * The sweep (worker every five minutes, and the nightly job): score leads never scored, changed
 * since their score, or scored more than a few hours ago; drop scores of closed leads; and tell each
 * owner, once, about their leads that dropped out of Hot.
 */
export async function scoreSweep(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const stale = new Date(now.getTime() - RESCORE_AFTER_HOURS * 3_600_000);
    const due = await tx
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .leftJoin(
        leadScores,
        and(eq(leadScores.tenantId, leads.tenantId), eq(leadScores.leadId, leads.id)),
      )
      .where(
        and(
          eq(pipelineStages.category, "open"),
          isNull(leads.deletedAt),
          isNull(leads.mergedIntoId),
          or(
            isNull(leadScores.leadId),
            lt(leadScores.scoredAt, leads.lastActivityAt),
            lt(leadScores.scoredAt, stale),
          ),
        ),
      )
      .orderBy(sql`${leadScores.scoredAt} asc nulls first`)
      .limit(2000);
    // Scores of leads that were won, lost, deleted or merged.
    const closed = await tx
      .select({ id: leadScores.leadId })
      .from(leadScores)
      .innerJoin(leads, eq(leads.id, leadScores.leadId))
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .where(
        or(
          ne(pipelineStages.category, "open"),
          isNotNull(leads.deletedAt),
          isNotNull(leads.mergedIntoId),
        ),
      )
      .limit(2000);
    const changes = await rescoreLeads(
      tx,
      tenantId,
      [...new Set([...due.map((d) => d.id), ...closed.map((c) => c.id)])],
      now,
    );
    const cooled = await tx
      .select({ leadId: leadScores.leadId, cooledAt: leadScores.cooledAt, ownerId: leads.ownerId })
      .from(leadScores)
      .innerJoin(leads, eq(leads.id, leadScores.leadId))
      .where(
        and(
          ne(leadScores.band, "hot"),
          isNotNull(leadScores.cooledAt),
          gte(leadScores.cooledAt, new Date(now.getTime() - COOLED_WINDOW_DAYS * DAY)),
          or(
            isNull(leadScores.cooledNotifiedAt),
            lt(leadScores.cooledNotifiedAt, leadScores.cooledAt),
          ),
        ),
      )
      .limit(500);
    for (const c of cooled) {
      await notify(tx, tenantId, [c.ownerId], "lead_cooled", c.leadId);
      await tx
        .update(leadScores)
        .set({ cooledNotifiedAt: now })
        .where(eq(leadScores.leadId, c.leadId));
    }
    return { scored: due.length, changed: changes.length, cooled: cooled.length };
  });
}

// ---- Reading -----------------------------------------------------------------------------------

/** One lead's score and reasons (the lead must already be known to be in scope). */
export async function scoreOf(tx: Tx, leadId: string) {
  const [r] = await tx
    .select({
      score: leadScores.score,
      band: leadScores.band,
      factors: leadScores.factors,
      scoredAt: leadScores.scoredAt,
      cooledAt: leadScores.cooledAt,
    })
    .from(leadScores)
    .where(eq(leadScores.leadId, leadId));
  return r ?? null;
}

const listColumns = {
  leadId: leads.id,
  name: contacts.name,
  ownerName: users.name,
  score: leadScores.score,
  band: leadScores.band,
  factors: leadScores.factors,
  cooledAt: leadScores.cooledAt,
  hotAt: leadScores.hotAt,
  stageName: pipelineStages.name,
  stageTone: pipelineStages.tone,
  lastActivityAt: leads.lastActivityAt,
};

function listQuery(tx: Tx) {
  return tx
    .select(listColumns)
    .from(leadScores)
    .innerJoin(leads, eq(leads.id, leadScores.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .leftJoin(users, eq(users.id, leads.ownerId));
}

/**
 * "Call these first": the user's own open leads, hottest first. For a reader with team or firm-wide
 * scope, the hottest leads they can see (a manager often owns none).
 */
export async function callFirst(tx: Tx, ctx: PolicySubject, team = false, limit = 6) {
  return listQuery(tx)
    .where(
      and(
        team
          ? leadScope(ctx, {
              ownerId: leads.ownerId,
              createdBy: leads.createdBy,
              deletedAt: leads.deletedAt,
            })
          : and(eq(leads.ownerId, ctx.userId), isNull(leads.deletedAt)),
        eq(pipelineStages.category, "open"),
        ne(leadScores.band, "cold"),
      ),
    )
    .orderBy(desc(leadScores.score), desc(leads.lastActivityAt))
    .limit(limit);
}

/** Leads in the reader's scope that dropped out of Hot in the last week, most recent first. */
export async function wentCold(tx: Tx, ctx: PolicySubject, now = new Date(), limit = 20) {
  return listQuery(tx)
    .where(
      and(
        leadScope(ctx, {
          ownerId: leads.ownerId,
          createdBy: leads.createdBy,
          deletedAt: leads.deletedAt,
        }),
        eq(pipelineStages.category, "open"),
        ne(leadScores.band, "hot"),
        gte(leadScores.cooledAt, new Date(now.getTime() - COOLED_WINDOW_DAYS * DAY)),
      ),
    )
    .orderBy(desc(leadScores.cooledAt))
    .limit(limit);
}
export type ScoredLeadRow = Awaited<ReturnType<typeof callFirst>>[number];
