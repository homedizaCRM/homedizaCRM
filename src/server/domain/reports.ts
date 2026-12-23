import "server-only";
import { and, asc, desc, eq, gte, isNull, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  bookings,
  customFieldDefs,
  developers,
  leads,
  pipelineStages,
  projects,
  siteVisits,
  tasks,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import { confirmedBooking, visibleBooking } from "./bookings";
import { leadVisible } from "./leads";
import { financialYear, istDateKey } from "@/lib/format";

type Subject = PolicySubject & { tenantId: string };

export {
  REPORT_DIMS,
  REPORT_MEASURES,
  reportSpec,
  type ReportEntity,
  type ReportSpec,
} from "@/lib/report-spec";
import type { ReportEntity, ReportSpec } from "@/lib/report-spec";

/** Group-by test; "owner" here is a dimension, not a role. */
const groupedBy = (spec: ReportSpec, dim: string) => spec.groupBy === dim;

export type ReportRow = { key: string; label: string | null; value: number; amountPaise: bigint };
export type ReportResult = {
  spec: ReportSpec;
  /** How the client should label keys: translated enums, names, or months. */
  dim:
    | "stage"
    | "source"
    | "name"
    | "month"
    | "bookingStage"
    | "visitStatus"
    | "taskStatus"
    | "taskKind"
    | "custom";
  rows: ReportRow[];
  total: number;
  totalPaise: bigint;
};

/** IST calendar bounds: [from 00:00, to + 1 day 00:00). */
const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const istEnd = (d: string) => new Date(istStart(d).getTime() + 86_400_000);
const month = (col: SQL | unknown) =>
  sql<string>`to_char((${col} at time zone 'Asia/Kolkata'), 'YYYY-MM')`;

/** The entity permission a report or export needs, besides report.read / export.run. */
export function reportAllowed(ctx: PolicySubject, entity: ReportEntity): boolean {
  switch (entity) {
    case "leads":
      return can(ctx, "lead.read");
    case "bookings":
      return can(ctx, "booking.read");
    case "visits":
      return can(ctx, "visit.read");
    case "tasks":
      return can(ctx, "lead.read");
  }
}

async function customDim(tx: Tx, entity: "lead" | "booking", key: string) {
  const [d] = await tx
    .select({ type: customFieldDefs.type, label: customFieldDefs.label })
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.entity, entity), eq(customFieldDefs.key, key)));
  if (!d || !["select", "boolean"].includes(d.type))
    throw new ValidationError("Group by a pick-list or yes/no field.", {
      groupBy: ["Group by a pick-list or yes/no field."],
    });
}

export async function runReport(tx: Tx, ctx: Subject, spec: ReportSpec): Promise<ReportResult> {
  if (!reportAllowed(ctx, spec.entity)) throw new NotFoundError();
  const custom = spec.groupBy.startsWith("custom:") ? spec.groupBy.slice(7) : null;
  // Inlined below as a literal so GROUP BY matches the select; the spec regex allows [a-z0-9_] only.
  if (custom !== null && !/^[a-z][a-z0-9_]{1,39}$/.test(custom))
    throw new ValidationError("Bad field key.");
  let rows: { key: string | null; label: string | null; n: number; amount: string }[];
  let dim: ReportResult["dim"];

  if (spec.entity === "leads") {
    const where: (SQL | undefined)[] = [leadVisible(ctx)];
    if (spec.from) where.push(gte(leads.createdAt, istStart(spec.from)));
    if (spec.to) where.push(lt(leads.createdAt, istEnd(spec.to)));
    if (spec.source) where.push(eq(leads.source, spec.source));
    if (spec.ownerId) where.push(eq(leads.ownerId, spec.ownerId));
    if (custom) await customDim(tx, "lead", custom);
    const [key, label, order]: [SQL, SQL, SQL] =
      spec.groupBy === "stage"
        ? [
            sql`${pipelineStages.id}::text`,
            sql`${pipelineStages.name}`,
            sql`min(${pipelineStages.position})`,
          ]
        : spec.groupBy === "source"
          ? [sql`${leads.source}::text`, sql`null::text`, sql`count(*) desc`]
          : groupedBy(spec, "owner")
            ? [sql`${leads.ownerId}::text`, sql`${users.name}`, sql`count(*) desc`]
            : spec.groupBy === "month"
              ? [month(leads.createdAt), sql`null::text`, month(leads.createdAt)]
              : [
                  sql`(${leads.custom} ->> ${sql.raw(`'${custom}'`)})`,
                  sql`null::text`,
                  sql`count(*) desc`,
                ];
    dim =
      spec.groupBy === "stage"
        ? "stage"
        : spec.groupBy === "source"
          ? "source"
          : groupedBy(spec, "owner")
            ? "name"
            : spec.groupBy === "month"
              ? "month"
              : "custom";
    rows = await tx
      .select({
        key: sql<string | null>`${key}`,
        label: sql<string | null>`max(${label})`,
        n: sql<number>`count(*)::int`,
        amount: sql<string>`'0'`,
      })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .leftJoin(users, eq(users.id, leads.ownerId))
      .where(and(...where))
      .groupBy(key)
      .orderBy(order)
      .limit(100);
  } else if (spec.entity === "bookings") {
    const where: (SQL | undefined)[] = [visibleBooking(ctx), confirmedBooking()];
    if (spec.from) where.push(gte(bookings.bookedOn, spec.from));
    if (spec.to) where.push(sql`${bookings.bookedOn} <= ${spec.to}`);
    if (spec.ownerId) where.push(eq(bookings.ownerId, spec.ownerId));
    if (spec.groupBy === "stage") where.splice(1, 1);
    if (custom) await customDim(tx, "booking", custom);
    const bookedMonth = sql<string>`to_char(${bookings.bookedOn}, 'YYYY-MM')`;
    const [key, label, order]: [SQL, SQL, SQL] =
      spec.groupBy === "stage"
        ? [
            sql`${bookings.stage}::text`,
            sql`null::text`,
            sql`min(array_position(enum_range(null::booking_stage), ${bookings.stage}))`,
          ]
        : spec.groupBy === "project"
          ? [sql`${bookings.projectId}::text`, sql`${projects.name}`, sql`count(*) desc`]
          : spec.groupBy === "developer"
            ? [sql`${bookings.developerId}::text`, sql`${developers.name}`, sql`count(*) desc`]
            : groupedBy(spec, "owner")
              ? [sql`${bookings.ownerId}::text`, sql`${users.name}`, sql`count(*) desc`]
              : spec.groupBy === "month"
                ? [bookedMonth, sql`null::text`, bookedMonth]
                : [
                    sql`(${bookings.custom} ->> ${sql.raw(`'${custom}'`)})`,
                    sql`null::text`,
                    sql`count(*) desc`,
                  ];
    dim =
      spec.groupBy === "stage"
        ? "bookingStage"
        : spec.groupBy === "month"
          ? "month"
          : custom
            ? "custom"
            : "name";
    const amount =
      spec.measure === "commission" ? bookings.commissionPaise : bookings.agreementValuePaise;
    rows = await tx
      .select({
        key: sql<string | null>`${key}`,
        label: sql<string | null>`max(${label})`,
        n: sql<number>`count(*)::int`,
        amount: sql<string>`coalesce(sum(${amount}), 0)::text`,
      })
      .from(bookings)
      .leftJoin(projects, eq(projects.id, bookings.projectId))
      .leftJoin(developers, eq(developers.id, bookings.developerId))
      .leftJoin(users, eq(users.id, bookings.ownerId))
      .where(and(...where))
      .groupBy(key)
      .orderBy(order)
      .limit(100);
  } else if (spec.entity === "visits") {
    const where: (SQL | undefined)[] = [leadVisible(ctx)];
    if (spec.from) where.push(gte(siteVisits.scheduledAt, istStart(spec.from)));
    if (spec.to) where.push(lt(siteVisits.scheduledAt, istEnd(spec.to)));
    if (spec.ownerId) where.push(eq(siteVisits.agentId, spec.ownerId));
    const [key, label, order]: [SQL, SQL, SQL] =
      spec.groupBy === "status"
        ? [sql`${siteVisits.status}::text`, sql`null::text`, sql`count(*) desc`]
        : spec.groupBy === "project"
          ? [sql`${siteVisits.projectId}::text`, sql`${projects.name}`, sql`count(*) desc`]
          : spec.groupBy === "agent"
            ? [sql`${siteVisits.agentId}::text`, sql`${users.name}`, sql`count(*) desc`]
            : [month(siteVisits.scheduledAt), sql`null::text`, month(siteVisits.scheduledAt)];
    dim = spec.groupBy === "status" ? "visitStatus" : spec.groupBy === "month" ? "month" : "name";
    rows = await tx
      .select({
        key: sql<string | null>`${key}`,
        label: sql<string | null>`max(${label})`,
        n: sql<number>`count(*)::int`,
        amount: sql<string>`'0'`,
      })
      .from(siteVisits)
      .innerJoin(leads, eq(leads.id, siteVisits.leadId))
      .leftJoin(projects, eq(projects.id, siteVisits.projectId))
      .leftJoin(users, eq(users.id, siteVisits.agentId))
      .where(and(...where))
      .groupBy(key)
      .orderBy(order)
      .limit(100);
  } else {
    const now = new Date();
    const where: (SQL | undefined)[] = [leadVisible(ctx)];
    if (spec.from) where.push(gte(tasks.dueAt, istStart(spec.from)));
    if (spec.to) where.push(lt(tasks.dueAt, istEnd(spec.to)));
    if (spec.ownerId) where.push(eq(tasks.assigneeId, spec.ownerId));
    const status = sql`case when ${tasks.doneAt} is not null then 'done' when ${tasks.dueAt} < ${now} then 'overdue' else 'open' end`;
    const [key, label, order]: [SQL, SQL, SQL] =
      spec.groupBy === "status"
        ? [status, sql`null::text`, sql`count(*) desc`]
        : spec.groupBy === "kind"
          ? [sql`${tasks.kind}::text`, sql`null::text`, sql`count(*) desc`]
          : spec.groupBy === "assignee"
            ? [sql`${tasks.assigneeId}::text`, sql`${users.name}`, sql`count(*) desc`]
            : [month(tasks.dueAt), sql`null::text`, month(tasks.dueAt)];
    dim =
      spec.groupBy === "status"
        ? "taskStatus"
        : spec.groupBy === "kind"
          ? "taskKind"
          : spec.groupBy === "month"
            ? "month"
            : "name";
    rows = await tx
      .select({
        key: sql<string | null>`${key}`,
        label: sql<string | null>`max(${label})`,
        n: sql<number>`count(*)::int`,
        amount: sql<string>`'0'`,
      })
      .from(tasks)
      .innerJoin(leads, eq(leads.id, tasks.leadId))
      .leftJoin(users, eq(users.id, tasks.assigneeId))
      .where(and(...where))
      .groupBy(key)
      .orderBy(order)
      .limit(100);
  }
  const out: ReportRow[] = rows.map((r) => ({
    key: r.key ?? "",
    label: r.label,
    value: r.n,
    amountPaise: BigInt(r.amount),
  }));
  return {
    spec,
    dim,
    rows: out,
    total: out.reduce((s, r) => s + r.value, 0),
    totalPaise: out.reduce((s, r) => s + r.amountPaise, 0n),
  };
}

// ---- Dashboard -----------------------------------------------------------------------------------

export const dashboardInput = z.object({
  period: z.enum(["month", "quarter", "fy", "last30"]).default("month"),
});

/** IST date bounds for a dashboard period, as yyyy-mm-dd (inclusive). */
export function periodBounds(period: z.output<typeof dashboardInput>["period"], now = new Date()) {
  const today = istDateKey(now);
  const [y, m] = today.split("-").map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, "0");
  if (period === "month") return { from: `${y}-${pad(m)}-01`, to: today };
  if (period === "last30") {
    const d = new Date(istStart(today).getTime() - 29 * 86_400_000);
    return { from: istDateKey(d), to: today };
  }
  if (period === "fy") return { from: `${financialYear(now).slice(0, 4)}-04-01`, to: today };
  // Indian quarters follow the FY: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar.
  const qStart = m >= 4 ? m - ((m - 4) % 3) : 1;
  return { from: `${y}-${pad(qStart)}-01`, to: today };
}

export async function dashboard(
  tx: Tx,
  ctx: Subject,
  period: z.output<typeof dashboardInput>["period"],
) {
  const { from, to } = periodBounds(period);
  const start = istStart(from);
  const end = istEnd(to);
  const seeLeads = can(ctx, "lead.read");
  const seeBookings = can(ctx, "booking.read");
  const seeVisits = can(ctx, "visit.read");

  const [leadKpi] = seeLeads
    ? await tx
        .select({
          created: sql<number>`count(*)::int`,
          responded: sql<number>`count(*) filter (where ${leads.firstRespondedAt} is not null)::int`,
          onTime: sql<number>`count(*) filter (where ${leads.firstResponseDueAt} is not null and ${leads.firstRespondedAt} <= ${leads.firstResponseDueAt})::int`,
          withSla: sql<number>`count(*) filter (where ${leads.firstResponseDueAt} is not null)::int`,
        })
        .from(leads)
        .where(and(leadVisible(ctx), gte(leads.createdAt, start), lt(leads.createdAt, end)))
    : [];
  const [visitKpi] = seeVisits
    ? await tx
        .select({
          done: sql<number>`count(*) filter (where ${siteVisits.status} = 'done')::int`,
          planned: sql<number>`count(*)::int`,
        })
        .from(siteVisits)
        .innerJoin(leads, eq(leads.id, siteVisits.leadId))
        .where(
          and(
            leadVisible(ctx),
            gte(siteVisits.scheduledAt, start),
            lt(siteVisits.scheduledAt, end),
          ),
        )
    : [];
  const [bookingKpi] = seeBookings
    ? await tx
        .select({
          n: sql<number>`count(*)::int`,
          value: sql<string>`coalesce(sum(${bookings.agreementValuePaise}), 0)::text`,
          commission: sql<string>`coalesce(sum(${bookings.commissionPaise}), 0)::text`,
        })
        .from(bookings)
        .where(
          and(
            visibleBooking(ctx),
            confirmedBooking(),
            gte(bookings.bookedOn, from),
            sql`${bookings.bookedOn} <= ${to}`,
          ),
        )
    : [];

  // Funnel: open pipeline now, by stage (not limited to the period).
  const funnel = seeLeads
    ? await tx
        .select({
          id: pipelineStages.id,
          name: pipelineStages.name,
          category: pipelineStages.category,
          n: sql<number>`count(${leads.id})::int`,
        })
        .from(leads)
        .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
        .where(and(leadVisible(ctx), eq(pipelineStages.category, "open")))
        .groupBy(
          pipelineStages.id,
          pipelineStages.name,
          pipelineStages.category,
          pipelineStages.position,
        )
        .orderBy(asc(pipelineStages.position))
    : [];

  // Sources in the period, with how many of those leads are won.
  const sources = seeLeads
    ? await tx
        .select({
          source: leads.source,
          n: sql<number>`count(*)::int`,
          won: sql<number>`count(*) filter (where ${pipelineStages.category} = 'won')::int`,
        })
        .from(leads)
        .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
        .where(and(leadVisible(ctx), gte(leads.createdAt, start), lt(leads.createdAt, end)))
        .groupBy(leads.source)
        .orderBy(desc(sql`count(*)`))
    : [];

  // Team: per owner, leads in the period, visits done, bookings and brokerage.
  const team =
    seeLeads && (can(ctx, "lead.read.team") || can(ctx, "lead.read.all"))
      ? await tx.execute<{
          user_id: string;
          name: string;
          leads: number;
          visits: number;
          bookings: number;
          commission: string;
        }>(sql`
          with l as (
            select ${leads.ownerId} as uid, count(*)::int as n from ${leads}
            where ${leadVisible(ctx)} and ${leads.createdAt} >= ${start} and ${leads.createdAt} < ${end}
            group by 1
          ), v as (
            select ${siteVisits.agentId} as uid, count(*)::int as n from ${siteVisits}
            join ${leads} on ${leads.id} = ${siteVisits.leadId}
            where ${leadVisible(ctx)} and ${siteVisits.status} = 'done'
              and ${siteVisits.scheduledAt} >= ${start} and ${siteVisits.scheduledAt} < ${end}
            group by 1
          ), b as (
            select ${bookings.ownerId} as uid, count(*)::int as n, sum(${bookings.commissionPaise}) as c
            from ${bookings}
            where ${seeBookings ? visibleBooking(ctx) : sql`false`} and ${confirmedBooking()}
              and ${bookings.bookedOn} >= ${from} and ${bookings.bookedOn} <= ${to}
            group by 1
          ), ids as (select uid from l union select uid from v union select uid from b)
          select u.id as user_id, u.name, coalesce(l.n, 0) as leads, coalesce(v.n, 0) as visits,
                 coalesce(b.n, 0) as bookings, coalesce(b.c, 0)::text as commission
          from ids join users u on u.id = ids.uid
          left join l on l.uid = ids.uid left join v on v.uid = ids.uid left join b on b.uid = ids.uid
          order by coalesce(b.c, 0) desc, coalesce(l.n, 0) desc
          limit 30
        `)
      : { rows: [] };

  // Brokerage by month over the last 12 months.
  const today = istDateKey(new Date());
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  const months: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(ty, tm - 1 - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const trendRows = seeBookings
    ? await tx
        .select({
          month: sql<string>`to_char(${bookings.bookedOn}, 'YYYY-MM')`,
          n: sql<number>`count(*)::int`,
          commission: sql<string>`coalesce(sum(${bookings.commissionPaise}), 0)::text`,
          value: sql<string>`coalesce(sum(${bookings.agreementValuePaise}), 0)::text`,
        })
        .from(bookings)
        .where(
          and(visibleBooking(ctx), confirmedBooking(), gte(bookings.bookedOn, `${months[0]}-01`)),
        )
        .groupBy(sql`1`)
    : [];
  const leadTrend = seeLeads
    ? await tx
        .select({
          month: sql<string>`to_char((${leads.createdAt} at time zone 'Asia/Kolkata'), 'YYYY-MM')`,
          n: sql<number>`count(*)::int`,
        })
        .from(leads)
        .where(and(leadVisible(ctx), gte(leads.createdAt, istStart(`${months[0]}-01`))))
        .groupBy(sql`1`)
    : [];
  const leadsByMonth = new Map(leadTrend.map((r) => [r.month, r.n]));
  const byMonth = new Map(trendRows.map((r) => [r.month, r]));
  const trend = months.map((m) => ({
    month: m,
    bookings: byMonth.get(m)?.n ?? 0,
    commissionPaise: BigInt(byMonth.get(m)?.commission ?? "0"),
    valuePaise: BigInt(byMonth.get(m)?.value ?? "0"),
    leads: leadsByMonth.get(m) ?? 0,
  }));

  return {
    period,
    from,
    to,
    kpi: {
      leads: seeLeads ? (leadKpi?.created ?? 0) : null,
      slaPercent:
        seeLeads && leadKpi && leadKpi.withSla > 0
          ? Math.round((leadKpi.onTime * 100) / leadKpi.withSla)
          : null,
      visitsDone: seeVisits ? (visitKpi?.done ?? 0) : null,
      visitsPlanned: seeVisits ? (visitKpi?.planned ?? 0) : null,
      bookings: seeBookings ? (bookingKpi?.n ?? 0) : null,
      bookingValuePaise: seeBookings ? BigInt(bookingKpi?.value ?? "0") : null,
      commissionPaise: seeBookings ? BigInt(bookingKpi?.commission ?? "0") : null,
    },
    funnel,
    sources,
    team: team.rows.map((r) => ({
      userId: r.user_id,
      name: r.name,
      leads: Number(r.leads),
      visits: Number(r.visits),
      bookings: Number(r.bookings),
      commissionPaise: BigInt(r.commission),
    })),
    trend,
    can: { leads: seeLeads, bookings: seeBookings, visits: seeVisits },
  };
}

/** Custom fields a report can group by: pick-lists and yes/no on leads and bookings. */
export async function groupableCustomFields(tx: Tx) {
  return tx
    .select({
      entity: customFieldDefs.entity,
      key: customFieldDefs.key,
      label: customFieldDefs.label,
    })
    .from(customFieldDefs)
    .where(
      and(
        isNull(customFieldDefs.archivedAt),
        sql`${customFieldDefs.type} in ('select', 'boolean')`,
        sql`${customFieldDefs.entity} in ('lead', 'booking')`,
      ),
    )
    .orderBy(asc(customFieldDefs.position));
}
