import "server-only";
import { and, eq, gte, isNull, lt, lte, or } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import { alias } from "drizzle-orm/pg-core";
import {
  contacts,
  invoiceLines,
  invoices,
  leads,
  leases,
  notifications,
  units,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { canSaveListing, ForbiddenError, type PolicySubject } from "@/server/policy";
import { formatDate, formatRent, istDateKey } from "@/lib/format";
import { invoiceTotals } from "@/lib/invoice";
import { LEASE_RENEWAL_DAYS } from "@/lib/inventory-options";
import { escalatedRent, leaseEnd, nextDay } from "@/lib/leases";
import { uuidv7 } from "@/lib/uuid";
import { firmBilling, invoicedForLease, LEASE_SIDE_CAP, markLeadWon } from "./bookings";
import { getUnitRow, money, optText, requiredMoney } from "./inventory";
import { addActivity, getVisibleLead } from "./leads";
import { getVisibleOwner } from "./owners";

type Subject = PolicySubject & { tenantId: string };
const ownerContact = alias(contacts, "lease_owner");

/**
 * Leases (M11): a rental home let to the tenant of a lead. Signing marks the home rented and the
 * tenant's lead won; ending puts the home back on the market; renewing closes the lease as
 * "renewed" and starts the next term the day after. Who may act follows the listing rules
 * (owner.manage), the owner must be visible, and the tenant's lead must be in the user's lead scope.
 */
const months = z.coerce.number().int().min(1, "At least 1 month.").max(120, "At most 10 years.");
const termFields = {
  months,
  lockInMonths: z.coerce.number().int().min(0).max(120).default(0),
  noticeMonths: z.coerce.number().int().min(0).max(6).default(1),
  rent: requiredMoney,
  deposit: money.optional(),
  /** Yearly increase in whole percent (0–30). */
  escalationPct: z.coerce.number().min(0).max(30).default(0),
  brokerageOwner: money.optional(),
  brokerageTenant: money.optional(),
  notes: optText(1000),
  /** M12: nudge the agent each month on the rent day. */
  rentReminders: z.boolean().default(false),
  rentDueDay: z.coerce.number().int().min(1).max(28).optional(),
};
const checkTerm = (v: { months: number; lockInMonths: number }, c: z.RefinementCtx) => {
  if (v.lockInMonths > v.months)
    c.addIssue({
      code: "custom",
      path: ["lockInMonths"],
      message: "Lock-in can't be longer than the lease.",
    });
};

export const leaseInput = z
  .object({
    unitId: z.uuid(),
    leadId: z.uuid({ error: "Pick the tenant's lead." }),
    startOn: z.iso.date({ error: "Pick the start date." }),
    ...termFields,
  })
  .superRefine(checkTerm);
export type LeaseInput = z.output<typeof leaseInput>;

export const renewInput = z.object({ leaseId: z.uuid(), ...termFields }).superRefine(checkTerm);

export const endInput = z.object({
  leaseId: z.uuid(),
  outcome: z.enum(["ended", "cancelled"]),
  endedOn: z.iso.date({ error: "Pick the move-out date." }),
  reason: optText(200),
});

const bps = (pct: number) => Math.round(pct * 100);
const rupees = (p: bigint | null) => (p === null ? null : Number(p / 100n));
const unitLabel = (u: { society: string | null; unitNumber: string }) =>
  [u.society, u.unitNumber].filter(Boolean).join(" · ");

/** A lease the subject may see: its owner must be visible (owner.read). */
export async function getVisibleLease(tx: Tx, ctx: Subject, leaseId: string) {
  const [l] = await tx.select().from(leases).where(eq(leases.id, leaseId)).limit(1);
  if (!l) throw new NotFoundError();
  await getVisibleOwner(tx, ctx, l.ownerId);
  return l;
}

/** A lease the subject may change: visible, and they may manage rental listings. */
async function manageableLease(tx: Tx, ctx: Subject, leaseId: string) {
  const l = await getVisibleLease(tx, ctx, leaseId);
  if (!canSaveListing(ctx, "rental")) throw new ForbiddenError("owner.manage");
  return l;
}

async function setUnitStatus(
  tx: Tx,
  actor: AuditActor,
  unitId: string,
  from: string,
  to: "rented" | "available",
) {
  if (from === to) return;
  await tx
    .update(units)
    .set({ status: to, holdUntil: null, holdBy: null, holdNote: null })
    .where(eq(units.id, unitId));
  await record(tx, actor, {
    action: "unit.status",
    entityType: "unit",
    entityId: unitId,
    before: { status: from },
    after: { status: to, via: "lease" },
  });
}

const auditTerm = (l: typeof leases.$inferSelect) => ({
  unitId: l.unitId,
  leadId: l.leadId,
  startOn: l.startOn,
  endOn: l.endOn,
  months: l.months,
  lockInMonths: l.lockInMonths,
  noticeMonths: l.noticeMonths,
  rentRupees: rupees(l.rentPaise),
  depositRupees: rupees(l.depositPaise),
  escalationBps: l.escalationBps,
  brokerageOwnerRupees: rupees(l.brokerageOwnerPaise),
  brokerageTenantRupees: rupees(l.brokerageTenantPaise),
  rentReminders: l.rentReminders,
  rentDueDay: l.rentDueDay,
});

/** Rent falls due on the start day each month, capped at the 28th so every month has it. */
const dueDayOf = (startOn: string) => Math.min(Number(startOn.slice(8, 10)), 28);

export async function createLease(tx: Tx, ctx: Subject, actor: AuditActor, input: LeaseInput) {
  const u = await getUnitRow(tx, input.unitId);
  if (u.listingKind !== "rental" || !u.ownerId) throw new NotFoundError();
  await getVisibleOwner(tx, ctx, u.ownerId);
  if (!canSaveListing(ctx, "rental")) throw new ForbiddenError("owner.manage");
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  const [active] = await tx
    .select({ id: leases.id })
    .from(leases)
    .where(and(eq(leases.unitId, u.id), eq(leases.status, "active")))
    .limit(1);
  if (active) throw new ValidationError("This home already has a lease. End or renew it first.");
  if (u.status === "sold" || u.status === "booked")
    throw new ValidationError("This home is no longer on the market.");

  const [l] = await tx
    .insert(leases)
    .values({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      unitId: u.id,
      ownerId: u.ownerId,
      leadId: lead.id,
      agentId: lead.ownerId ?? ctx.userId,
      startOn: input.startOn,
      endOn: leaseEnd(input.startOn, input.months),
      months: input.months,
      lockInMonths: input.lockInMonths,
      noticeMonths: input.noticeMonths,
      rentPaise: input.rent,
      depositPaise: input.deposit ?? 0n,
      escalationBps: bps(input.escalationPct),
      brokerageOwnerPaise: input.brokerageOwner ?? 0n,
      brokerageTenantPaise: input.brokerageTenant ?? 0n,
      notes: input.notes ?? null,
      rentReminders: input.rentReminders,
      rentDueDay: input.rentDueDay ?? dueDayOf(input.startOn),
      createdBy: ctx.userId,
    })
    .returning();
  await record(tx, actor, {
    action: "lease.create",
    entityType: "lease",
    entityId: l!.id,
    after: auditTerm(l!),
  });
  await setUnitStatus(tx, actor, u.id, u.status, "rented");
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "lease", {
    event: "signed",
    leaseId: l!.id,
    unit: unitLabel(u),
    endOn: l!.endOn,
  });
  await markLeadWon(tx, ctx, actor, lead.id, "lease");
  return { id: l!.id, endOn: l!.endOn };
}

export async function endLease(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof endInput>,
) {
  const l = await manageableLease(tx, ctx, input.leaseId);
  if (l.status !== "active") throw new ValidationError("This lease has already ended.");
  if (input.endedOn < l.startOn)
    throw new ValidationError("The move-out date is before the lease started.");
  await tx
    .update(leases)
    .set({
      status: input.outcome,
      endedOn: input.endedOn,
      endReason: input.reason ?? null,
      updatedAt: new Date(),
    })
    .where(eq(leases.id, l.id));
  await record(tx, actor, {
    action: "lease.end",
    entityType: "lease",
    entityId: l.id,
    before: { status: l.status },
    after: { status: input.outcome, endedOn: input.endedOn },
  });
  const u = await getUnitRow(tx, l.unitId);
  if (u.status === "rented") await setUnitStatus(tx, actor, u.id, u.status, "available");
  await addActivity(tx, ctx.tenantId, l.leadId, ctx.userId, "lease", {
    event: input.outcome,
    leaseId: l.id,
    unit: unitLabel(u),
  });
  return { id: l.id };
}

/** The suggested next term: same length and terms, rent raised by the yearly increase. */
export function renewalDraft(l: typeof leases.$inferSelect) {
  return {
    startOn: nextDay(l.endOn),
    months: l.months,
    rentPaise: escalatedRent(l.rentPaise, l.escalationBps),
  };
}

export async function renewLease(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof renewInput>,
) {
  const old = await manageableLease(tx, ctx, input.leaseId);
  if (old.status !== "active") throw new ValidationError("Only an active lease can be renewed.");
  const startOn = nextDay(old.endOn);
  await tx
    .update(leases)
    .set({ status: "renewed", endedOn: old.endOn, updatedAt: new Date() })
    .where(eq(leases.id, old.id));
  const [l] = await tx
    .insert(leases)
    .values({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      unitId: old.unitId,
      ownerId: old.ownerId,
      leadId: old.leadId,
      agentId: old.agentId ?? ctx.userId,
      startOn,
      endOn: leaseEnd(startOn, input.months),
      months: input.months,
      lockInMonths: input.lockInMonths,
      noticeMonths: input.noticeMonths,
      rentPaise: input.rent,
      depositPaise: input.deposit ?? old.depositPaise,
      escalationBps: bps(input.escalationPct),
      brokerageOwnerPaise: input.brokerageOwner ?? 0n,
      brokerageTenantPaise: input.brokerageTenant ?? 0n,
      renewedFromId: old.id,
      notes: input.notes ?? null,
      rentReminders: input.rentReminders,
      rentDueDay: input.rentDueDay ?? old.rentDueDay,
      createdBy: ctx.userId,
    })
    .returning();
  await record(tx, actor, {
    action: "lease.renew",
    entityType: "lease",
    entityId: l!.id,
    before: { leaseId: old.id, rentRupees: rupees(old.rentPaise), endOn: old.endOn },
    after: auditTerm(l!),
  });
  const u = await getUnitRow(tx, old.unitId);
  await setUnitStatus(tx, actor, u.id, u.status, "rented");
  await addActivity(tx, ctx.tenantId, old.leadId, ctx.userId, "lease", {
    event: "renewed",
    leaseId: l!.id,
    unit: unitLabel(u),
    endOn: l!.endOn,
  });
  return { id: l!.id, endOn: l!.endOn };
}

/**
 * Daily lease nudges to the agent who closed each lease: once when it is 60 days from its end
 * (talk renewal), and once after its last day if nobody renewed or ended it.
 */
export async function leaseNudges(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const today = istDateKey(now);
    const soon = istDateKey(new Date(now.getTime() + LEASE_RENEWAL_DAYS * 86_400_000));
    const rows = (where: ReturnType<typeof and>) =>
      tx
        .select({
          id: leases.id,
          leadId: leases.leadId,
          agentId: leases.agentId,
          endOn: leases.endOn,
          society: units.society,
          unitNumber: units.unitNumber,
        })
        .from(leases)
        .innerJoin(units, eq(units.id, leases.unitId))
        .where(where);
    const notify = async (
      r: Awaited<ReturnType<typeof rows>>[number],
      kind: "lease_renewal" | "lease_ended" | "rent_due",
    ) => {
      if (!r.agentId) return false;
      await tx.insert(notifications).values({
        id: uuidv7(),
        tenantId,
        userId: r.agentId,
        kind,
        leadId: r.leadId,
        data: { leaseId: r.id, detail: unitLabel(r) },
      });
      await tx
        .update(leases)
        .set(
          kind === "lease_renewal"
            ? { renewalNudgedAt: now }
            : kind === "rent_due"
              ? { rentNudgedOn: today }
              : { endNudgedAt: now },
        )
        .where(eq(leases.id, r.id));
      return true;
    };
    let renewals = 0;
    for (const r of await rows(
      and(
        eq(leases.status, "active"),
        isNull(leases.renewalNudgedAt),
        gte(leases.endOn, today),
        lte(leases.endOn, soon),
      ),
    ))
      if (await notify(r, "lease_renewal")) renewals++;
    let ended = 0;
    for (const r of await rows(
      and(eq(leases.status, "active"), isNull(leases.endNudgedAt), lt(leases.endOn, today)),
    ))
      if (await notify(r, "lease_ended")) ended++;
    // Rent day: once a month from the due day on (a missed day still nudges later that month),
    // never in the month the lease starts (the first rent is paid at signing).
    const monthStart = `${today.slice(0, 8)}01`;
    let rent = 0;
    for (const r of await rows(
      and(
        eq(leases.status, "active"),
        eq(leases.rentReminders, true),
        lte(leases.rentDueDay, Number(today.slice(8, 10))),
        lt(leases.startOn, monthStart),
        gte(leases.endOn, today),
        or(isNull(leases.rentNudgedOn), lt(leases.rentNudgedOn, monthStart)),
      ),
    ))
      if (await notify(r, "rent_due")) rent++;
    return { renewals, ended, rent };
  });
}

export const remindersInput = z.object({
  leaseId: z.uuid(),
  rentReminders: z.boolean(),
  rentDueDay: z.coerce.number().int().min(1).max(28),
});

export async function setRentReminders(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof remindersInput>,
) {
  const l = await manageableLease(tx, ctx, input.leaseId);
  if (l.status !== "active") throw new ValidationError("This lease has already ended.");
  await tx
    .update(leases)
    .set({
      rentReminders: input.rentReminders,
      rentDueDay: input.rentDueDay,
      updatedAt: new Date(),
    })
    .where(eq(leases.id, l.id));
  await record(tx, actor, {
    action: "lease.update",
    entityType: "lease",
    entityId: l.id,
    before: { rentReminders: l.rentReminders, rentDueDay: l.rentDueDay },
    after: { rentReminders: input.rentReminders, rentDueDay: input.rentDueDay },
  });
  return { id: l.id };
}

// ---- Brokerage invoices (M12) ------------------------------------------------------------------

export const leaseInvoiceInput = z.object({
  leaseId: z.uuid(),
  side: z.enum(["owner", "tenant"]),
});

/**
 * A draft GST invoice for the brokerage still to bill on one side of a lease: to the owner, or to
 * the tenant. Same numbering, PDF and payments as booking invoices; place of supply defaults to the
 * firm's state (a person renting locally), editable on the draft.
 */
export async function createInvoiceForLease(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof leaseInvoiceInput>,
) {
  const l = await getVisibleLease(tx, ctx, input.leaseId);
  if (l.status === "cancelled") throw new ValidationError("This lease was cancelled.");
  const agreed = l[LEASE_SIDE_CAP[input.side]];
  if (agreed <= 0n)
    throw new ValidationError("No brokerage was agreed from this side. Renew or edit the lease.");
  const left = agreed - (await invoicedForLease(tx, l.id, input.side));
  if (left <= 0n) throw new ValidationError("This brokerage is already invoiced.");

  const [names] = await tx
    .select({
      owner: ownerContact.name,
      tenant: contacts.name,
      society: units.society,
      unitNumber: units.unitNumber,
      locality: units.locality,
    })
    .from(leases)
    .innerJoin(units, eq(units.id, leases.unitId))
    .innerJoin(ownerContact, eq(ownerContact.id, leases.ownerId))
    .innerJoin(leads, eq(leads.id, leases.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(leases.id, l.id));
  const home = [
    unitLabel({ society: names?.society ?? null, unitNumber: names?.unitNumber ?? "" }),
    names?.locality,
  ]
    .filter(Boolean)
    .join(", ");
  const description = `Brokerage for letting ${home} (${l.months} months from ${formatDate(l.startOn)}, rent ${formatRent(l.rentPaise)})`;
  const firm = await firmBilling(tx);
  const id = uuidv7();
  const totals = invoiceTotals([{ amountPaise: left }], 1800, firm.stateCode, firm.stateCode);
  const billedName = names?.[input.side] ?? "—";
  await tx.insert(invoices).values({
    id,
    tenantId: ctx.tenantId,
    leaseId: l.id,
    leaseSide: input.side,
    billedName,
    billedStateCode: firm.stateCode,
    supplierGstin: firm.gstin,
    supplierStateCode: firm.stateCode,
    placeOfSupply: firm.stateCode,
    gstBps: 1800,
    ...totals,
    createdBy: ctx.userId,
  });
  await tx.insert(invoiceLines).values({
    id: uuidv7(),
    tenantId: ctx.tenantId,
    invoiceId: id,
    description,
    amountPaise: left,
  });
  await record(tx, actor, {
    action: "invoice.create",
    entityType: "invoice",
    entityId: id,
    after: { leaseId: l.id, side: input.side, taxablePaise: left.toString() },
  });
  return { id };
}
