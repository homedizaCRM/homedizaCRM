import "server-only";
import { and, eq, gte, inArray, isNull, lt, lte, ne, notInArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import { bookings, developers, mandates, notifications, projects, units } from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { PolicySubject } from "@/server/policy";
import { istDateKey } from "@/lib/format";
import { MANDATE_ENDING_DAYS, MANDATE_KINDS, slabRate, type CommissionSlab } from "@/lib/mandates";
import { parsePercent } from "@/lib/pricing";
import { uuidv7 } from "@/lib/uuid";
import { money, optInt, optText } from "./inventory";
import { membersWith } from "./routing";

type Subject = PolicySubject & { tenantId: string };

const MAX_SLABS = 10;
const MAX_BLOCK = 2000;

const slabInput = z.object({
  fromUnit: z.coerce.number().int().min(1).max(100_000),
  percent: z.string().trim().max(10),
});

/** Slabs as typed ("from unit 11, 2.5 %") → sorted basis-point slabs starting at unit 1. */
function toSlabs(rows: z.output<typeof slabInput>[]): CommissionSlab[] {
  const slabs: CommissionSlab[] = [];
  for (const r of rows) {
    if (!r.percent) continue; // a blank row in the form
    const bps = parsePercent(r.percent);
    if (bps === null || bps > 2000)
      throw new ValidationError("Enter each rate like 2 or 1.5 (up to 20 %).", {
        commissionSlabs: ["Enter each rate like 2 or 1.5 (up to 20 %)."],
      });
    slabs.push({ fromUnit: r.fromUnit, bps });
  }
  slabs.sort((a, b) => a.fromUnit - b.fromUnit);
  if (slabs.length && slabs[0]!.fromUnit !== 1)
    throw new ValidationError("The first slab starts at unit 1.", {
      commissionSlabs: ["The first slab starts at unit 1."],
    });
  if (new Set(slabs.map((s) => s.fromUnit)).size !== slabs.length)
    throw new ValidationError("Two slabs start at the same unit.", {
      commissionSlabs: ["Two slabs start at the same unit."],
    });
  return slabs;
}

export const mandateInput = z.object({
  projectId: z.uuid(),
  /** Blank = the project's developer. */
  developerId: z.uuid().nullable().optional(),
  kind: z.enum(MANDATE_KINDS).default("non_exclusive"),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  targetUnits: optInt(1, 100_000),
  targetValue: money.optional(),
  commissionSlabs: z.array(slabInput).max(MAX_SLABS).default([]),
  notes: optText(1000),
});
export const mandateUpdateInput = mandateInput.extend({ id: z.uuid() });

async function resolveParties(
  tx: Tx,
  input: z.output<typeof mandateInput>,
): Promise<{ projectId: string; developerId: string }> {
  const [p] = await tx
    .select({ id: projects.id, developerId: projects.developerId })
    .from(projects)
    .where(eq(projects.id, input.projectId));
  if (!p) throw new NotFoundError();
  const developerId = input.developerId ?? p.developerId;
  if (!developerId)
    throw new ValidationError("Pick the developer who gave this mandate.", {
      developerId: ["Pick the developer who gave this mandate."],
    });
  const [d] = await tx
    .select({ id: developers.id })
    .from(developers)
    .where(eq(developers.id, developerId));
  if (!d) throw new NotFoundError();
  return { projectId: p.id, developerId: d.id };
}

/** Two mandates for one project cannot run over the same days. */
async function assertNoOverlap(
  tx: Tx,
  projectId: string,
  startsOn: string,
  endsOn: string,
  except?: string,
) {
  const [clash] = await tx
    .select({ id: mandates.id })
    .from(mandates)
    .where(
      and(
        eq(mandates.projectId, projectId),
        lte(mandates.startsOn, endsOn),
        gte(mandates.endsOn, startsOn),
        except ? ne(mandates.id, except) : undefined,
      ),
    )
    .limit(1);
  if (clash)
    throw new ValidationError("This project already has a mandate for some of these dates.", {
      startsOn: ["This project already has a mandate for some of these dates."],
    });
}

function values(input: z.output<typeof mandateInput>, slabs: CommissionSlab[]) {
  if (input.endsOn < input.startsOn)
    throw new ValidationError("The mandate must end on or after its start.", {
      endsOn: ["The mandate must end on or after its start."],
    });
  return {
    kind: input.kind,
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    targetUnits: input.targetUnits ?? null,
    targetValuePaise: input.targetValue ?? null,
    commissionSlabs: slabs,
    notes: input.notes ?? null,
  };
}

/** What the audit log keeps: terms only (no personal data exists on a mandate). */
const auditView = (m: {
  projectId: string;
  developerId: string;
  kind: string;
  startsOn: string;
  endsOn: string;
  targetUnits: number | null;
  targetValuePaise: bigint | null;
  commissionSlabs: CommissionSlab[];
}) => ({
  projectId: m.projectId,
  developerId: m.developerId,
  kind: m.kind,
  startsOn: m.startsOn,
  endsOn: m.endsOn,
  targetUnits: m.targetUnits,
  targetValuePaise: m.targetValuePaise?.toString() ?? null,
  slabs: m.commissionSlabs.map((s) => `${s.fromUnit}:${s.bps}`).join(","),
});

export async function createMandate(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof mandateInput>,
) {
  const parties = await resolveParties(tx, input);
  const v = values(input, toSlabs(input.commissionSlabs));
  await assertNoOverlap(tx, parties.projectId, v.startsOn, v.endsOn);
  const id = uuidv7();
  await tx
    .insert(mandates)
    .values({ id, tenantId: ctx.tenantId, createdBy: ctx.userId, ...parties, ...v });
  await record(tx, actor, {
    action: "mandate.create",
    entityType: "mandate",
    entityId: id,
    after: auditView({ ...parties, ...v }),
  });
  return { id };
}

export async function getMandate(tx: Tx, id: string) {
  const [m] = await tx.select().from(mandates).where(eq(mandates.id, id));
  if (!m) throw new NotFoundError();
  return m;
}

export async function updateMandate(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof mandateUpdateInput>,
) {
  const before = await getMandate(tx, input.id);
  const parties = await resolveParties(tx, input);
  const v = values(input, toSlabs(input.commissionSlabs));
  await assertNoOverlap(tx, parties.projectId, v.startsOn, v.endsOn, before.id);
  // Moving a mandate to another project frees its block, which belonged to the old project.
  if (parties.projectId !== before.projectId)
    await tx.update(units).set({ mandateId: null }).where(eq(units.mandateId, before.id));
  // New dates can need the ending reminders again.
  const nudges = v.endsOn !== before.endsOn ? { endingNudgedAt: null, endedNudgedAt: null } : {};
  await tx
    .update(mandates)
    .set({ ...parties, ...v, ...nudges, updatedAt: new Date() })
    .where(eq(mandates.id, before.id));
  await record(tx, actor, {
    action: "mandate.update",
    entityType: "mandate",
    entityId: before.id,
    before: auditView(before),
    after: auditView({ ...parties, ...v }),
  });
  return { id: before.id };
}

export async function deleteMandate(tx: Tx, actor: AuditActor, id: string) {
  const m = await getMandate(tx, id);
  // The block is freed by the foreign key (ON DELETE SET NULL); bookings are untouched.
  await tx.delete(mandates).where(eq(mandates.id, m.id));
  await record(tx, actor, {
    action: "mandate.delete",
    entityType: "mandate",
    entityId: m.id,
    before: auditView(m),
  });
  return { ok: true };
}

export const mandateUnitsInput = z.object({
  mandateId: z.uuid(),
  unitIds: z.array(z.uuid()).max(MAX_BLOCK),
});

/**
 * Set the block of units the developer gave the firm under this mandate: exactly these units, all
 * new-sale units of the mandate's project. A unit already in another mandate's block is refused.
 */
export async function setMandateUnits(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof mandateUnitsInput>,
) {
  const m = await getMandate(tx, input.mandateId);
  const ids = [...new Set(input.unitIds)];
  if (ids.length) {
    const found = await tx
      .select({ id: units.id, mandateId: units.mandateId })
      .from(units)
      .where(
        and(
          inArray(units.id, ids),
          eq(units.projectId, m.projectId),
          eq(units.listingKind, "primary"),
        ),
      );
    if (found.length !== ids.length) throw new NotFoundError();
    if (found.some((u) => u.mandateId && u.mandateId !== m.id))
      throw new ValidationError("Some of these units are in another mandate's block.");
  }
  const freed = await tx
    .update(units)
    .set({ mandateId: null })
    .where(and(eq(units.mandateId, m.id), ids.length ? notInArray(units.id, ids) : undefined))
    .returning({ id: units.id });
  const added = ids.length
    ? await tx
        .update(units)
        .set({ mandateId: m.id })
        .where(and(inArray(units.id, ids), isNull(units.mandateId)))
        .returning({ id: units.id })
    : [];
  await record(tx, actor, {
    action: "mandate.units",
    entityType: "mandate",
    entityId: m.id,
    after: { block: ids.length, added: added.length, removed: freed.length },
  });
  return { block: ids.length };
}

/** Bookings that count towards a mandate: its project, booked within its dates, not cancelled. */
export const countsTowards = (m: { projectId: string; startsOn: string; endsOn: string }) =>
  and(
    eq(bookings.projectId, m.projectId),
    gte(bookings.bookedOn, m.startsOn),
    lte(bookings.bookedOn, m.endsOn),
    ne(bookings.stage, "cancelled"),
    isNull(bookings.cancelledAt),
  );

/** Units sold, agreement value and brokerage booked under a mandate (all bookings, firm-wide). */
export async function mandateProgress(
  tx: Tx,
  m: { projectId: string; startsOn: string; endsOn: string },
) {
  const [r] = await tx
    .select({
      units: sql<number>`count(*)::int`,
      valuePaise: sql<string>`coalesce(sum(${bookings.agreementValuePaise}), 0)::text`,
      commissionPaise: sql<string>`coalesce(sum(${bookings.commissionPaise}), 0)::text`,
    })
    .from(bookings)
    .where(countsTowards(m));
  return {
    units: r?.units ?? 0,
    valuePaise: BigInt(r?.valuePaise ?? "0"),
    commissionPaise: BigInt(r?.commissionPaise ?? "0"),
  };
}

/**
 * The brokerage rate a new booking of this project on `on` earns under an active mandate with
 * slabs: the slab for the next unit sold. Null when no mandate with slabs covers that day.
 */
export async function mandateRateFor(tx: Tx, projectId: string, on: string) {
  const [m] = await tx
    .select()
    .from(mandates)
    .where(
      and(eq(mandates.projectId, projectId), lte(mandates.startsOn, on), gte(mandates.endsOn, on)),
    )
    .limit(1);
  if (!m || !m.commissionSlabs.length) return null;
  const sold = await mandateProgress(tx, m);
  return { mandateId: m.id, bps: slabRate(m.commissionSlabs, sold.units + 1) };
}

/**
 * Daily mandate nudges to everyone who manages mandates and to whoever added it: once when it is
 * 30 days from its end (talk extension with the builder), and once after its last day.
 */
export async function mandateNudges(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const today = istDateKey(now);
    const soon = istDateKey(new Date(now.getTime() + MANDATE_ENDING_DAYS * 86_400_000));
    const managers = await membersWith(tx, "mandate.manage");
    const rows = (where: SQL | undefined) =>
      tx
        .select({
          id: mandates.id,
          createdBy: mandates.createdBy,
          endsOn: mandates.endsOn,
          projectName: projects.name,
        })
        .from(mandates)
        .innerJoin(projects, eq(projects.id, mandates.projectId))
        .where(where);
    const notify = async (
      r: Awaited<ReturnType<typeof rows>>[number],
      kind: "mandate_ending" | "mandate_ended",
    ) => {
      const to = [...new Set([...managers, r.createdBy])];
      if (to.length)
        await tx.insert(notifications).values(
          to.map((userId) => ({
            id: uuidv7(),
            tenantId,
            userId,
            kind,
            data: { mandateId: r.id, detail: r.projectName, endsOn: r.endsOn },
          })),
        );
      await tx
        .update(mandates)
        .set(kind === "mandate_ending" ? { endingNudgedAt: now } : { endedNudgedAt: now })
        .where(eq(mandates.id, r.id));
    };
    const ending = await rows(
      and(
        isNull(mandates.endingNudgedAt),
        lte(mandates.startsOn, today),
        gte(mandates.endsOn, today),
        lte(mandates.endsOn, soon),
      ),
    );
    for (const r of ending) await notify(r, "mandate_ending");
    const ended = await rows(and(isNull(mandates.endedNudgedAt), lt(mandates.endsOn, today)));
    for (const r of ended) await notify(r, "mandate_ended");
    return { ending: ending.length, ended: ended.length };
  });
}
