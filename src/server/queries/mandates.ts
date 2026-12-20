import "server-only";
import { and, asc, desc, eq, gte, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { bookings, developers, mandates, projects, towers, units } from "@/server/db/schema";
import { effectiveStatus } from "@/server/domain/inventory";
import { countsTowards, getMandate, mandateProgress } from "@/server/domain/mandates";
import { defineQuery } from "@/server/ops/define";
import { can, type PolicySubject } from "@/server/policy";
import { istDateKey } from "@/lib/format";
import { MANDATE_ENDING_DAYS, mandatePhase, slabRate } from "@/lib/mandates";

export const MANDATE_VIEWS = ["active", "upcoming", "ended", "all"] as const;

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Booking columns of a mandate: same rule as countsTowards (project, dates, not cancelled). */
const soldIn = (col: SQL) => sql`(select ${col} from bookings b
  where b.project_id = ${mandates.projectId} and b.booked_on between ${mandates.startsOn} and ${mandates.endsOn}
  and b.stage <> 'cancelled' and b.cancelled_at is null)`;

function mandateRows(tx: Tx, where: SQL | undefined) {
  return tx
    .select({
      id: mandates.id,
      kind: mandates.kind,
      startsOn: mandates.startsOn,
      endsOn: mandates.endsOn,
      targetUnits: mandates.targetUnits,
      targetValuePaise: mandates.targetValuePaise,
      commissionSlabs: mandates.commissionSlabs,
      projectId: mandates.projectId,
      projectName: projects.name,
      developerId: mandates.developerId,
      developerName: developers.name,
      blockUnits: sql<number>`(select count(*)::int from units u where u.mandate_id = ${mandates.id})`,
      soldUnits: sql<number>`${soldIn(sql`count(*)::int`)}`,
      soldValuePaise: sql<string>`${soldIn(sql`coalesce(sum(b.agreement_value_paise), 0)::text`)}`,
      commissionPaise: sql<string>`${soldIn(sql`coalesce(sum(b.commission_paise), 0)::text`)}`,
    })
    .from(mandates)
    .innerJoin(projects, eq(projects.id, mandates.projectId))
    .innerJoin(developers, eq(developers.id, mandates.developerId))
    .where(where);
}

function shape(r: Awaited<ReturnType<typeof mandateRows>>[number], today: string) {
  const done = r.soldUnits;
  return {
    ...r,
    phase: mandatePhase(r, today),
    endingSoon: r.endsOn >= today && r.endsOn <= addDays(today, MANDATE_ENDING_DAYS),
    soldValuePaise: BigInt(r.soldValuePaise),
    commissionPaise: BigInt(r.commissionPaise),
    /** Rate the next booking would earn while the mandate runs. */
    nextBps: r.commissionSlabs.length ? slabRate(r.commissionSlabs, done + 1) : null,
  };
}
export type MandateRow = ReturnType<typeof shape>;

/** Projects and developers for the add/edit form (managers only). */
async function formOptions(tx: Tx, ctx: PolicySubject) {
  if (!can(ctx, "mandate.manage")) return { projectOptions: [], developerOptions: [] };
  const projectOptions = await tx
    .select({ id: projects.id, name: projects.name, developerId: projects.developerId })
    .from(projects)
    .where(isNull(projects.archivedAt))
    .orderBy(asc(projects.name));
  const developerOptions = await tx
    .select({ id: developers.id, name: developers.name })
    .from(developers)
    .orderBy(asc(developers.name));
  return { projectOptions, developerOptions };
}

export const mandateList = defineQuery({
  name: "mandates.list",
  auth: "tenant",
  permission: "mandate.read",
  input: z.object({
    view: z.enum(MANDATE_VIEWS).default("active"),
    projectId: z.uuid().optional(),
  }),
  probe: () => [{}, { view: "all" }],
  handler: async ({ tx, ctx, input }) => {
    const today = istDateKey(new Date());
    const byView: Record<(typeof MANDATE_VIEWS)[number], SQL | undefined> = {
      active: and(lte(mandates.startsOn, today), gte(mandates.endsOn, today)),
      upcoming: sql`${mandates.startsOn} > ${today}`,
      ended: lt(mandates.endsOn, today),
      all: undefined,
    };
    const rows = await mandateRows(
      tx,
      and(
        byView[input.view],
        input.projectId ? eq(mandates.projectId, input.projectId) : undefined,
      ),
    ).orderBy(input.view === "ended" ? desc(mandates.endsOn) : asc(mandates.endsOn));
    const live = (
      await mandateRows(tx, and(lte(mandates.startsOn, today), gte(mandates.endsOn, today)))
    ).map((r) => shape(r, today));
    const { projectOptions, developerOptions } = await formOptions(tx, ctx);
    return {
      view: input.view,
      today,
      rows: rows.map((r) => shape(r, today)),
      kpis: {
        active: live.length,
        endingSoon: live.filter((r) => r.endingSoon).length,
        soldUnits: live.reduce((n, r) => n + r.soldUnits, 0),
        targetUnits: live.reduce((n, r) => n + (r.targetUnits ?? 0), 0),
        commissionPaise: live.reduce((n, r) => n + r.commissionPaise, 0n),
      },
      projectOptions,
      developerOptions,
      can: { manage: can(ctx, "mandate.manage") },
    };
  },
});

export const mandateDetail = defineQuery({
  name: "mandates.get",
  auth: "tenant",
  permission: "mandate.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.mandateId }),
  handler: async ({ tx, ctx, input }) => {
    const today = istDateKey(new Date());
    const m = await getMandate(tx, input.id);
    const [row] = await mandateRows(tx, eq(mandates.id, m.id));
    const progress = await mandateProgress(tx, m);
    // Counted bookings, without buyer names (mandate.read does not grant lead access).
    const sold = await tx
      .select({
        id: bookings.id,
        bookedOn: bookings.bookedOn,
        stage: bookings.stage,
        unitNumber: units.unitNumber,
        agreementValuePaise: bookings.agreementValuePaise,
        commissionBps: bookings.commissionBps,
        commissionPaise: bookings.commissionPaise,
        inBlock: sql<boolean>`${units.mandateId} is not distinct from ${m.id}`,
      })
      .from(bookings)
      .leftJoin(units, eq(units.id, bookings.unitId))
      .where(countsTowards(m))
      .orderBy(asc(bookings.bookedOn), asc(bookings.createdAt));
    const projectUnits = await tx
      .select({
        id: units.id,
        unitNumber: units.unitNumber,
        towerName: towers.name,
        floor: units.floor,
        bhk: units.bhk,
        status: effectiveStatus,
        pricePaise: units.pricePaise,
        mandateId: units.mandateId,
      })
      .from(units)
      .leftJoin(towers, eq(towers.id, units.towerId))
      .where(and(eq(units.projectId, m.projectId), eq(units.listingKind, "primary")))
      .orderBy(asc(towers.name), asc(units.floor), asc(units.unitNumber))
      .limit(2000);
    return {
      today,
      ...(await formOptions(tx, ctx)),
      mandate: shape(row!, today),
      notes: m.notes,
      progress,
      sold: sold.map((s, i) => ({ ...s, nth: i + 1 })),
      block: projectUnits.filter((u) => u.mandateId === m.id),
      /** Units that can join the block (not in another mandate's block). */
      unitOptions: can(ctx, "mandate.manage")
        ? projectUnits
            .filter((u) => !u.mandateId || u.mandateId === m.id)
            .map(({ mandateId, ...u }) => ({ ...u, inBlock: mandateId === m.id }))
        : [],
      can: { manage: can(ctx, "mandate.manage"), bookings: can(ctx, "booking.read") },
    };
  },
});

export type MandateList = Awaited<ReturnType<typeof mandateList.run>>;
export type MandateDetail = Awaited<ReturnType<typeof mandateDetail.run>>;
