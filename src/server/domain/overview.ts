import "server-only";
import { and, asc, count, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { countsInOneTrip } from "@/server/db/batch";
import { withTenantRead, type Tx } from "@/server/db/client";
import {
  bookingPayments,
  bookings,
  channelPartnerPayouts,
  incentives,
  leadScores,
  leads,
  memberships,
  messages,
  pipelineStages,
  salesTargets,
  siteVisits,
  tasks,
  units,
  users,
} from "@/server/db/schema";
import { can, type PolicySubject } from "@/server/policy";
import { followupFilter } from "@/server/queries/leads";
import { istDateKey, istDayStart } from "@/lib/ist";
import {
  DUE_SOON_DAYS,
  FAILED_DAYS,
  HOT_QUIET_DAYS,
  monthToDate,
  type OverviewWarning,
} from "@/lib/overview";
import { lastMonths } from "@/lib/analytics";
import { AGEING_BUCKETS } from "@/lib/collections";
import { SELLING_ROLES } from "@/lib/targets";
import { confirmedBooking } from "./bookings";
import { collectionsView } from "./collections";
import { leadVisible } from "./leads";
import { rewardsList } from "./referrals";

/**
 * M40 owner dashboard: the whole firm on one screen. Called only for firm-wide viewers
 * (canSeeFirmOverview); every money block also needs its own permission. Counts and money only:
 * names are staff names, never buyers' details.
 */

const DAY = 86_400_000;
const ist = (d: string) => new Date(`${d}T00:00:00+05:30`);
const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
const big = (v: string | null | undefined) => BigInt(v ?? "0");

export async function firmOverview(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  now = new Date(),
) {
  const today = istDateKey(now);
  const m = monthToDate(today);
  const seeBookings = can(ctx, "booking.read");
  const seeVisits = can(ctx, "visit.read");

  const open = eq(pipelineStages.category, "open");
  // Four independent chains of reads at once: this transaction plus three read-only ones bound
  // to the same firm and user (withTenantRead). Each sees its own snapshot, which is fine for a
  // dashboard; it saves about 30 one-after-another database trips.
  const fork = <T>(fn: (tx: Tx) => Promise<T>) =>
    withTenantRead({ tenantId: ctx.tenantId, userId: ctx.userId }, fn);

  const months = async (tx: Tx) => {
    // ---- This month so far vs the same days last month ----
    const period = async (from: string, to: string) => {
      const [start, end] = [ist(from), ist(to)];
      const newLeads = await n(
        tx
          .select({ n: count() })
          .from(leads)
          .where(
            and(
              leadVisible(ctx),
              isNull(leads.mergedIntoId),
              gte(leads.createdAt, start),
              lt(leads.createdAt, end),
            ),
          ),
      );
      const visitsDone = seeVisits
        ? await n(
            tx
              .select({ n: count() })
              .from(siteVisits)
              .where(
                and(
                  eq(siteVisits.status, "done"),
                  gte(siteVisits.scheduledAt, start),
                  lt(siteVisits.scheduledAt, end),
                ),
              ),
          )
        : null;
      const [b] = seeBookings
        ? await tx
            .select({
              n: sql<number>`count(*)::int`,
              value: sql<string>`coalesce(sum(${bookings.agreementValuePaise}), 0)::text`,
              brokerage: sql<string>`coalesce(sum(${bookings.commissionPaise}), 0)::text`,
            })
            .from(bookings)
            .where(and(confirmedBooking(), gte(bookings.bookedOn, from), lt(bookings.bookedOn, to)))
        : [];
      return {
        newLeads,
        visitsDone,
        bookings: b ? b.n : null,
        valuePaise: b ? b.value : null,
        brokeragePaise: b ? b.brokerage : null,
      };
    };
    const thisMonth = await period(m.from, m.to);
    const lastMonth = await period(m.prevFrom, m.prevTo);

    const [target] = can(ctx, "target.read")
      ? await tx
          .select({
            visits: sql<number>`coalesce(sum(${salesTargets.visits}), 0)::int`,
            bookings: sql<number>`coalesce(sum(${salesTargets.bookings}), 0)::int`,
            value: sql<string>`coalesce(sum(${salesTargets.valuePaise}), 0)::text`,
          })
          .from(salesTargets)
          .where(eq(salesTargets.month, m.from))
      : [];
    return { thisMonth, lastMonth, target };
  };
  const pipelineAndMoney = async (tx: Tx) => {
    // ---- Pipeline ----
    const stages = await tx
      .select({
        name: pipelineStages.name,
        tone: pipelineStages.tone,
        position: sql<number>`min(${pipelineStages.position})::int`,
        n: sql<number>`count(*)::int`,
        budget: sql<string>`coalesce(sum(coalesce(${leads.budgetMaxPaise}, ${leads.budgetMinPaise})), 0)::text`,
      })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .where(and(leadVisible(ctx), open, isNull(leads.mergedIntoId)))
      .groupBy(pipelineStages.name, pipelineStages.tone)
      .orderBy(sql`min(${pipelineStages.position})`);
    const hot = await n(
      tx
        .select({ n: count() })
        .from(leads)
        .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
        .innerJoin(leadScores, eq(leadScores.leadId, leads.id))
        .where(and(leadVisible(ctx), open, eq(leadScores.band, "hot"))),
    );
    const [onHold] = seeBookings
      ? await tx
          .select({
            n: sql<number>`count(*)::int`,
            value: sql<string>`coalesce(sum(${bookings.agreementValuePaise}), 0)::text`,
          })
          .from(bookings)
          .where(eq(bookings.stage, "tentative"))
      : [];
    // ---- Money coming in ----
    const buyerPayments = seeBookings
      ? await (async () => {
          const left = sql`${bookingPayments.amountPaise} - ${bookingPayments.receivedPaise}`;
          const sum = (where: ReturnType<typeof and>) =>
            tx
              .select({
                n: sql<number>`count(*)::int`,
                amount: sql<string>`coalesce(sum(${left}), 0)::text`,
              })
              .from(bookingPayments)
              .innerJoin(bookings, eq(bookings.id, bookingPayments.bookingId))
              .where(
                and(
                  confirmedBooking(),
                  sql`${bookingPayments.receivedPaise} < ${bookingPayments.amountPaise}`,
                  where,
                ),
              );
          const soonTo = istDateKey(new Date(istDayStart(now).getTime() + DUE_SOON_DAYS * DAY));
          const [overdue] = await sum(and(lt(bookingPayments.dueOn, today)));
          const [soon] = await sum(
            and(gte(bookingPayments.dueOn, today), lt(bookingPayments.dueOn, soonTo)),
          );
          return {
            overdue: { n: overdue?.n ?? 0, amountPaise: overdue?.amount ?? "0" },
            dueSoon: { n: soon?.n ?? 0, amountPaise: soon?.amount ?? "0" },
          };
        })()
      : null;
    const brokerage = can(ctx, "invoice.read")
      ? await collectionsView(tx, ctx, now).then((c) => ({
          outstandingPaise: c.outstandingPaise.toString(),
          overduePaise: c.overduePaise.toString(),
          unbilledPaise: c.unbilledPaise.toString(),
          ageing: AGEING_BUCKETS.map((b) => ({ bucket: b, amountPaise: c.totals[b].toString() })),
        }))
      : null;
    // ---- Money going out ----
    const owed = async <T>(ok: boolean, f: () => Promise<T>) => (ok ? f() : null);
    const partnerPayouts = await owed(can(ctx, "channel.payout"), async () => {
      const [r] = await tx
        .select({
          n: sql<number>`count(*)::int`,
          amount: sql<string>`coalesce(sum(${channelPartnerPayouts.amountPaise}), 0)::text`,
        })
        .from(channelPartnerPayouts)
        .where(eq(channelPartnerPayouts.status, "due"));
      return { n: r?.n ?? 0, amountPaise: r?.amount ?? "0" };
    });
    const referralRewards = await owed(can(ctx, "referral.payout"), async () => {
      const r = await rewardsList(tx, "earned");
      return { n: r.owedCount, amountPaise: r.owedPaise.toString() };
    });
    const staffIncentives = await owed(can(ctx, "incentive.manage"), async () => {
      const rows = await tx
        .select({
          status: incentives.status,
          n: sql<number>`count(*)::int`,
          amount: sql<string>`coalesce(sum(${incentives.amountPaise}), 0)::text`,
        })
        .from(incentives)
        .where(inArray(incentives.status, ["pending", "approved"]))
        .groupBy(incentives.status);
      const of = (s: string) => rows.find((r) => r.status === s);
      return {
        toApprove: { n: of("pending")?.n ?? 0, amountPaise: of("pending")?.amount ?? "0" },
        toPay: { n: of("approved")?.n ?? 0, amountPaise: of("approved")?.amount ?? "0" },
      };
    });
    return {
      stages,
      hot,
      onHold,
      buyerPayments,
      brokerage,
      partnerPayouts,
      referralRewards,
      staffIncentives,
    };
  };
  const attentionAndTeam = async (tx: Tx) => {
    // ---- Needs attention ---- (six counts, one trip)
    const openLead = (extra: ReturnType<typeof and>) =>
      tx
        .select({ n: count() })
        .from(leads)
        .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
        .where(and(leadVisible(ctx), open, extra));
    const w = await countsInOneTrip(tx, {
      waiting: openLead(and(isNull(leads.firstRespondedAt), lt(leads.firstResponseDueAt, now))),
      overdueTasks: openLead(and(followupFilter("overdue"))),
      noFeedback: seeVisits ? openLead(and(followupFilter("no_feedback"))) : sql`0`,
      hotQuiet: tx
        .select({ n: count() })
        .from(leads)
        .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
        .innerJoin(leadScores, eq(leadScores.leadId, leads.id))
        .where(
          and(
            leadVisible(ctx),
            open,
            eq(leadScores.band, "hot"),
            lt(leads.lastActivityAt, new Date(now.getTime() - HOT_QUIET_DAYS * DAY)),
          ),
        ),
      failedMessages: tx
        .select({ n: count() })
        .from(messages)
        .where(
          and(
            eq(messages.status, "failed"),
            gte(messages.failedAt, istDayStart(now, -FAILED_DAYS)),
          ),
        ),
      holdsExpiring: can(ctx, "inventory.read")
        ? tx
            .select({ n: count() })
            .from(units)
            .where(
              and(
                eq(units.status, "hold"),
                gte(units.holdUntil, now),
                lt(units.holdUntil, new Date(now.getTime() + DAY)),
              ),
            )
        : sql`0`,
    });
    const warnings: { key: OverviewWarning; n: number }[] = (
      [
        "waiting",
        "overdueTasks",
        "noFeedback",
        "hotQuiet",
        "failedMessages",
        "holdsExpiring",
      ] as const
    ).map((key) => ({ key, n: w[key] }));
    // ---- Team this month ----
    const monthStart = ist(m.from);
    const monthEnd = ist(m.to);
    const people = await tx
      .select({ userId: memberships.userId, name: users.name, role: memberships.role })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.status, "active"), inArray(memberships.role, [...SELLING_ROLES])))
      .orderBy(asc(users.name));
    const byOwner = await tx
      .select({
        userId: leads.ownerId,
        open: sql<number>`count(*) FILTER (WHERE ${pipelineStages.category} = 'open')::int`,
        newLeads: sql<number>`count(*) FILTER (WHERE ${leads.createdAt} >= ${monthStart} AND ${leads.createdAt} < ${monthEnd})::int`,
        waiting: sql<number>`count(*) FILTER (WHERE ${pipelineStages.category} = 'open' AND ${leads.firstRespondedAt} IS NULL AND ${leads.firstResponseDueAt} < ${now})::int`,
      })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .where(and(leadVisible(ctx), isNull(leads.mergedIntoId)))
      .groupBy(leads.ownerId);
    const overdueBy = await tx
      .select({ userId: tasks.assigneeId, n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(and(isNull(tasks.doneAt), lt(tasks.dueAt, now)))
      .groupBy(tasks.assigneeId);
    const visitsBy = seeVisits
      ? await tx
          .select({ userId: siteVisits.agentId, n: sql<number>`count(*)::int` })
          .from(siteVisits)
          .where(
            and(
              eq(siteVisits.status, "done"),
              gte(siteVisits.scheduledAt, monthStart),
              lt(siteVisits.scheduledAt, monthEnd),
            ),
          )
          .groupBy(siteVisits.agentId)
      : [];
    const soldBy = seeBookings
      ? await tx
          .select({
            userId: bookings.ownerId,
            n: sql<number>`count(*)::int`,
            value: sql<string>`coalesce(sum(${bookings.agreementValuePaise}), 0)::text`,
          })
          .from(bookings)
          .where(
            and(confirmedBooking(), gte(bookings.bookedOn, m.from), lt(bookings.bookedOn, m.to)),
          )
          .groupBy(bookings.ownerId)
      : [];
    const team = people.map((p) => {
      const o = byOwner.find((r) => r.userId === p.userId);
      const s = soldBy.find((r) => r.userId === p.userId);
      return {
        userId: p.userId,
        name: p.name,
        role: p.role,
        openLeads: o?.open ?? 0,
        newLeads: o?.newLeads ?? 0,
        waiting: o?.waiting ?? 0,
        overdueTasks: overdueBy.find((r) => r.userId === p.userId)?.n ?? 0,
        visitsDone: seeVisits ? (visitsBy.find((r) => r.userId === p.userId)?.n ?? 0) : null,
        bookings: seeBookings ? (s?.n ?? 0) : null,
        valuePaise: seeBookings ? (s?.value ?? "0") : null,
      };
    });
    const unassigned = byOwner.find((r) => r.userId === null)?.open ?? 0;
    return { warnings, team, unassigned };
  };

  const [
    { thisMonth, lastMonth, target },
    {
      stages,
      hot,
      onHold,
      buyerPayments,
      brokerage,
      partnerPayouts,
      referralRewards,
      staffIncentives,
    },
    { warnings, team, unassigned },
    trends,
  ] = await Promise.all([
    months(tx),
    fork(pipelineAndMoney),
    fork(attentionAndTeam),
    fork((t) => overviewTrends(t, ctx, today, m, { seeBookings, seeVisits })),
  ]);

  return {
    today,
    month: m.month,
    day: m.day,
    thisMonth,
    lastMonth,
    target: target
      ? { visits: target.visits, bookings: target.bookings, valuePaise: target.value }
      : null,
    pipeline: {
      openLeads: stages.reduce((a, s) => a + s.n, 0),
      budgetPaise: stages.reduce((a, s) => a + big(s.budget), 0n).toString(),
      hot,
      unassigned,
      stages: stages.map((s) => ({ name: s.name, tone: s.tone, n: s.n, budgetPaise: s.budget })),
      onHold: onHold ? { n: onHold.n, valuePaise: onHold.value } : null,
    },
    moneyIn: { buyerPayments, brokerage },
    moneyOut: { partnerPayouts, referralRewards, staffIncentives },
    warnings,
    team,
    trends,
  };
}

export { lastMonths };

const FUNNEL_DAYS = 90;
const TOP_SOURCES = 6;

/**
 * Series for the Overview charts: 12 months of leads, visits and bookings; leads per day this month
 * and last month; the last 90 days' funnel and sources. Same scope and permissions as the rest.
 */
async function overviewTrends(
  tx: Tx,
  ctx: PolicySubject,
  today: string,
  m: ReturnType<typeof monthToDate>,
  see: { seeBookings: boolean; seeVisits: boolean },
) {
  const months = lastMonths(m.month, 12);
  const from = ist(`${months[0]}-01`);
  const monthOf = (col: Parameters<typeof sql>[1]) =>
    sql<string>`to_char((${col} at time zone 'Asia/Kolkata'), 'YYYY-MM')`;

  const leadMonths = await tx
    .select({ month: monthOf(leads.createdAt), n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(leadVisible(ctx), isNull(leads.mergedIntoId), gte(leads.createdAt, from)))
    .groupBy(sql`1`);
  const visitMonths = see.seeVisits
    ? await tx
        .select({ month: monthOf(siteVisits.scheduledAt), n: sql<number>`count(*)::int` })
        .from(siteVisits)
        .where(and(eq(siteVisits.status, "done"), gte(siteVisits.scheduledAt, from)))
        .groupBy(sql`1`)
    : [];
  const bookingMonths = see.seeBookings
    ? await tx
        .select({
          month: sql<string>`to_char(${bookings.bookedOn}, 'YYYY-MM')`,
          n: sql<number>`count(*)::int`,
          value: sql<string>`coalesce(sum(${bookings.agreementValuePaise}), 0)::text`,
          brokerage: sql<string>`coalesce(sum(${bookings.commissionPaise}), 0)::text`,
        })
        .from(bookings)
        .where(and(confirmedBooking(), gte(bookings.bookedOn, `${months[0]}-01`)))
        .groupBy(sql`1`)
    : [];
  const monthly = months.map((mo) => {
    const b = bookingMonths.find((r) => r.month === mo);
    return {
      month: mo,
      leads: leadMonths.find((r) => r.month === mo)?.n ?? 0,
      visits: see.seeVisits ? (visitMonths.find((r) => r.month === mo)?.n ?? 0) : null,
      bookings: see.seeBookings ? (b?.n ?? 0) : null,
      valuePaise: see.seeBookings ? (b?.value ?? "0") : null,
      brokeragePaise: see.seeBookings ? (b?.brokerage ?? "0") : null,
    };
  });

  // Leads per IST day, this month and all of last month.
  const dayRows = await tx
    .select({
      day: sql<string>`to_char((${leads.createdAt} at time zone 'Asia/Kolkata'), 'YYYY-MM-DD')`,
      n: sql<number>`count(*)::int`,
    })
    .from(leads)
    .where(
      and(
        leadVisible(ctx),
        isNull(leads.mergedIntoId),
        gte(leads.createdAt, ist(m.prevFrom)),
        lt(leads.createdAt, ist(m.to)),
      ),
    )
    .groupBy(sql`1`);
  const daysIn = (month: string) => {
    const [y, mo] = month.split("-").map(Number) as [number, number];
    return new Date(Date.UTC(y, mo, 0)).getUTCDate();
  };
  const series = (month: string, upTo: number) =>
    Array.from({ length: upTo }, (_, i) => {
      const key = `${month}-${String(i + 1).padStart(2, "0")}`;
      return dayRows.find((r) => r.day === key)?.n ?? 0;
    });
  const prevMonth = m.prevFrom.slice(0, 7);
  const daily = {
    month: m.month,
    prevMonth,
    daysInMonth: daysIn(m.month),
    thisMonth: series(m.month, m.day),
    lastMonth: series(prevMonth, daysIn(prevMonth)),
  };

  // Funnel and sources for leads that came in during the last 90 days.
  const since = new Date(ist(today).getTime() - (FUNNEL_DAYS - 1) * DAY);
  const recent = and(leadVisible(ctx), isNull(leads.mergedIntoId), gte(leads.createdAt, since));
  const booked = sql`EXISTS (SELECT 1 FROM bookings b WHERE b.lead_id = "leads"."id" AND b.stage NOT IN ('tentative', 'cancelled'))`;
  const visited = sql`EXISTS (SELECT 1 FROM site_visits v WHERE v.lead_id = "leads"."id" AND v.status = 'done')`;
  const [f] = await tx
    .select({
      leads: sql<number>`count(*)::int`,
      reached: sql<number>`count(*) FILTER (WHERE ${leads.firstRespondedAt} IS NOT NULL)::int`,
      visited: sql<number>`count(*) FILTER (WHERE ${visited})::int`,
      booked: sql<number>`count(*) FILTER (WHERE ${booked})::int`,
    })
    .from(leads)
    .where(recent);
  const funnel = {
    days: FUNNEL_DAYS,
    leads: f?.leads ?? 0,
    reached: f?.reached ?? 0,
    visited: see.seeVisits ? (f?.visited ?? 0) : null,
    booked: see.seeBookings ? (f?.booked ?? 0) : null,
  };
  const bySource = await tx
    .select({
      source: leads.source,
      leads: sql<number>`count(*)::int`,
      booked: sql<number>`count(*) FILTER (WHERE ${booked})::int`,
    })
    .from(leads)
    .where(recent)
    .groupBy(leads.source)
    .orderBy(sql`count(*) desc`);
  const top = bySource.slice(0, TOP_SOURCES);
  const rest = bySource.slice(TOP_SOURCES);
  const sources = [
    ...top.map((r) => ({ source: r.source as string, leads: r.leads, booked: r.booked })),
    ...(rest.length
      ? [
          {
            source: "rest",
            leads: rest.reduce((a, r) => a + r.leads, 0),
            booked: rest.reduce((a, r) => a + r.booked, 0),
          },
        ]
      : []),
  ].map((r) => ({ ...r, booked: see.seeBookings ? r.booked : null }));

  return { monthly, daily, funnel, sources };
}
