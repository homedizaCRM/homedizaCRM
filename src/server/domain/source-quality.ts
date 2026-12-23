import "server-only";
import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { adSpends, leads, pipelineStages, tenantSettings } from "@/server/db/schema";
import { canSeeAdRoi, type PolicySubject } from "@/server/policy";
import type { LeadSource } from "@/lib/lead-options";
import {
  MANY_LEADS,
  MIN_LEADS_FOR_VERDICT,
  SLOW_FACTOR,
  UNREACHABLE_SHARE,
  type SourceInsight,
} from "@/lib/source-quality";
import { nextMonthStart } from "@/lib/targets";
import type { LostReason } from "@/lib/winback";
import type { z } from "zod";
import { leadVisible } from "./leads";
import { periodBounds, type dashboardInput } from "./reports";

/**
 * M39 lead source quality. For leads that came in during the period (in the caller's lead scope),
 * per source: how many were reached and how fast, how many visited and booked, how many were lost
 * and the main reason, and (for firm-wide viewers) what the ad spend for those months bought.
 * Numbers only: no names or contact details.
 */

const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const istEnd = (d: string) => new Date(istStart(d).getTime() + 86_400_000);

export type SourceLine = {
  source: LeadSource;
  label: string;
  leads: number;
  reached: number;
  onTime: number;
  withSla: number;
  medianMinutes: number | null;
  visited: number;
  booked: number;
  lost: number;
  unreachable: number;
  topLostReason: LostReason | null;
  valuePaise: string;
  brokeragePaise: string;
  spendPaise: string | null;
};

type Period = z.output<typeof dashboardInput>["period"];

export async function sourceQuality(tx: Tx, ctx: PolicySubject, period: Period, now = new Date()) {
  const { from, to } = periodBounds(period, now);
  const start = istStart(from);
  const end = istEnd(to);
  const showMoney = canSeeAdRoi(ctx);
  const confirmed = sql`b.lead_id = "leads"."id" AND b.stage NOT IN ('tentative', 'cancelled')`;
  const minutes = sql`extract(epoch from (${leads.firstRespondedAt} - ${leads.createdAt})) / 60`;
  const inPeriod = and(
    leadVisible(ctx),
    isNull(leads.mergedIntoId),
    gte(leads.createdAt, start),
    lt(leads.createdAt, end),
  );
  const counts = {
    leads: sql<number>`count(*)::int`,
    reached: sql<number>`count(*) FILTER (WHERE ${leads.firstRespondedAt} IS NOT NULL)::int`,
    onTime: sql<number>`count(*) FILTER (WHERE ${leads.firstResponseDueAt} IS NOT NULL AND ${leads.firstRespondedAt} <= ${leads.firstResponseDueAt})::int`,
    withSla: sql<number>`count(*) FILTER (WHERE ${leads.firstResponseDueAt} IS NOT NULL)::int`,
    visited: sql<number>`count(*) FILTER (WHERE EXISTS (SELECT 1 FROM site_visits v WHERE v.lead_id = "leads"."id" AND v.status = 'done'))::int`,
    booked: sql<number>`count(*) FILTER (WHERE EXISTS (SELECT 1 FROM bookings b WHERE ${confirmed}))::int`,
    lost: sql<number>`count(*) FILTER (WHERE ${pipelineStages.category} = 'lost')::int`,
    unreachable: sql<number>`count(*) FILTER (WHERE ${pipelineStages.category} = 'lost' AND ${leads.lostReasonCode} = 'unreachable')::int`,
    value: sql<string>`coalesce(sum((SELECT sum(b.agreement_value_paise) FROM bookings b WHERE ${confirmed})), 0)::text`,
    brokerage: sql<string>`coalesce(sum((SELECT sum(b.commission_paise) FROM bookings b WHERE ${confirmed})), 0)::text`,
  };
  const bySource = await tx
    .select({
      source: leads.source,
      ...counts,
      median: sql<
        number | null
      >`percentile_cont(0.5) WITHIN GROUP (ORDER BY ${minutes}) FILTER (WHERE ${leads.firstRespondedAt} IS NOT NULL)`.mapWith(
        (v: unknown) => (v === null ? null : Number(v)),
      ),
    })
    .from(leads)
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(inPeriod)
    .groupBy(leads.source);
  const labelExpr = sql<string>`lower(btrim(coalesce(${leads.subSource}, '')))`;
  const bySub = await tx
    .select({
      source: leads.source,
      key: labelExpr,
      display: sql<string>`min(btrim(coalesce(${leads.subSource}, '')))`,
      ...counts,
    })
    .from(leads)
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(and(inPeriod, sql`btrim(coalesce(${leads.subSource}, '')) <> ''`))
    .groupBy(leads.source, labelExpr);
  const reasons = await tx
    .select({
      source: leads.source,
      reason: leads.lostReasonCode,
      n: sql<number>`count(*)::int`,
    })
    .from(leads)
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(
      and(inPeriod, eq(pipelineStages.category, "lost"), sql`${leads.lostReasonCode} IS NOT NULL`),
    )
    .groupBy(leads.source, leads.lostReasonCode);

  // Spend for every month the period touches (a 30-day window can span two months).
  const spendRows = showMoney
    ? await tx
        .select({
          source: adSpends.source,
          label: adSpends.label,
          amountPaise: adSpends.amountPaise,
        })
        .from(adSpends)
        .where(
          and(
            gte(adSpends.month, `${from.slice(0, 7)}-01`),
            lt(adSpends.month, nextMonthStart(`${to.slice(0, 7)}-01`)),
          ),
        )
    : [];
  const spendOf = (source: string, label?: string) =>
    spendRows
      .filter(
        (s) =>
          s.source === source && (label === undefined || s.label.trim().toLowerCase() === label),
      )
      .reduce((a, s) => a + s.amountPaise, 0n);

  const topReason = (source: string): LostReason | null => {
    const mine = reasons.filter((r) => r.source === source).sort((a, b) => b.n - a.n);
    return (mine[0]?.reason as LostReason | undefined) ?? null;
  };

  const sources: (SourceLine & { lines: SourceLine[] })[] = bySource.map((r) => ({
    source: r.source,
    label: "",
    leads: r.leads,
    reached: r.reached,
    onTime: r.onTime,
    withSla: r.withSla,
    medianMinutes: r.median,
    visited: r.visited,
    booked: r.booked,
    lost: r.lost,
    unreachable: r.unreachable,
    topLostReason: topReason(r.source),
    valuePaise: r.value,
    brokeragePaise: r.brokerage,
    spendPaise: showMoney ? spendOf(r.source).toString() : null,
    lines: bySub
      .filter((s) => s.source === r.source)
      .sort((a, b) => b.leads - a.leads)
      .slice(0, 8)
      .map((s) => ({
        source: s.source,
        label: s.display,
        leads: s.leads,
        reached: s.reached,
        onTime: s.onTime,
        withSla: s.withSla,
        medianMinutes: null,
        visited: s.visited,
        booked: s.booked,
        lost: s.lost,
        unreachable: s.unreachable,
        topLostReason: null,
        valuePaise: s.value,
        brokeragePaise: s.brokerage,
        spendPaise: showMoney ? spendOf(s.source, s.key).toString() : null,
      })),
  }));
  // Sources with spend but no leads in the period still show (money with nothing to show for it).
  if (showMoney)
    for (const src of new Set(spendRows.map((s) => s.source)))
      if (!sources.some((s) => s.source === src) && spendOf(src) > 0n)
        sources.push({
          source: src,
          label: "",
          leads: 0,
          reached: 0,
          onTime: 0,
          withSla: 0,
          medianMinutes: null,
          visited: 0,
          booked: 0,
          lost: 0,
          unreachable: 0,
          topLostReason: null,
          valuePaise: "0",
          brokeragePaise: "0",
          spendPaise: spendOf(src).toString(),
          lines: [],
        });
  sources.sort((a, b) => b.booked - a.booked || b.leads - a.leads);

  const [settings] = await tx
    .select({ minutes: tenantSettings.firstResponseMinutes })
    .from(tenantSettings)
    .limit(1);
  const target = settings?.minutes ?? 15;
  const total = sources.reduce(
    (t, s) => ({
      leads: t.leads + s.leads,
      reached: t.reached + s.reached,
      visited: t.visited + s.visited,
      booked: t.booked + s.booked,
      lost: t.lost + s.lost,
      spendPaise: t.spendPaise + BigInt(s.spendPaise ?? "0"),
      brokeragePaise: t.brokeragePaise + BigInt(s.brokeragePaise),
    }),
    { leads: 0, reached: 0, visited: 0, booked: 0, lost: 0, spendPaise: 0n, brokeragePaise: 0n },
  );
  return {
    period: { key: period, from, to },
    targetMinutes: target,
    sources,
    total: {
      ...total,
      spendPaise: showMoney ? total.spendPaise.toString() : null,
      brokeragePaise: total.brokeragePaise.toString(),
    },
    insights: insightsFor(sources, target),
    can: { money: showMoney },
  };
}

/** Plain findings for the top of the report, most useful first. */
export function insightsFor(
  sources: SourceLine[],
  targetMinutes: number,
): { key: SourceInsight; source: LeadSource; value: number | null }[] {
  const out: { key: SourceInsight; source: LeadSource; value: number | null }[] = [];
  const rate = (s: SourceLine) => s.booked / s.leads;
  const enough = sources.filter((s) => s.leads >= MIN_LEADS_FOR_VERDICT);
  const best = enough
    .filter((s) => s.booked > 0)
    .sort((a, b) => rate(b) - rate(a) || b.booked - a.booked)[0];
  if (best) out.push({ key: "best", source: best.source, value: Math.round(rate(best) * 100) });
  const cheapest = sources
    .filter((s) => s.booked > 0 && s.spendPaise !== null && BigInt(s.spendPaise) > 0n)
    .sort((a, b) =>
      Number(BigInt(a.spendPaise!) / BigInt(a.booked) - BigInt(b.spendPaise!) / BigInt(b.booked)),
    )[0];
  if (cheapest)
    out.push({
      key: "cheapest",
      source: cheapest.source,
      value: Number(BigInt(cheapest.spendPaise!) / BigInt(cheapest.booked)),
    });
  for (const s of sources) {
    if (s.spendPaise !== null && BigInt(s.spendPaise) > 0n && s.booked === 0)
      out.push({ key: "spendNoBookings", source: s.source, value: Number(BigInt(s.spendPaise)) });
    else if (s.leads >= MANY_LEADS && s.booked === 0)
      out.push({ key: "manyNoBookings", source: s.source, value: s.leads });
    if (
      s.reached >= MIN_LEADS_FOR_VERDICT &&
      s.medianMinutes !== null &&
      s.medianMinutes > targetMinutes * SLOW_FACTOR
    )
      out.push({ key: "slow", source: s.source, value: Math.round(s.medianMinutes) });
    if (s.leads >= MIN_LEADS_FOR_VERDICT && s.unreachable / s.leads >= UNREACHABLE_SHARE)
      out.push({
        key: "unreachable",
        source: s.source,
        value: Math.round((s.unreachable / s.leads) * 100),
      });
  }
  return out.slice(0, 6);
}
