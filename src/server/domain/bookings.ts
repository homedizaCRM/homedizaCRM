import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { diff, record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  bookingPayments,
  bookings,
  commissionRules,
  developers,
  invoiceCounters,
  invoiceLines,
  invoicePayments,
  invoices,
  leads,
  notifications,
  pipelineStages,
  projects,
  tenantSettings,
  towers,
  units,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { bookingScope, can, type PolicySubject } from "@/server/policy";
import { addActivity, assertActiveMember, getVisibleLead } from "./leads";
import { financialYear, formatINR, istDateKey, parseINR } from "@/lib/format";
import { GST_STATE_CODES } from "@/lib/gst";
import { commissionFor, invoiceNumber, invoiceTotals } from "@/lib/invoice";
import { parsePercent } from "@/lib/pricing";
import { uuidv7 } from "@/lib/uuid";
import { GSTIN, noAadhaar } from "@/lib/validation";

type Subject = PolicySubject & { tenantId: string };

// ---- Input helpers -------------------------------------------------------------------------------

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .pipe(noAadhaar)
    .transform((v) => v || null)
    .nullable()
    .optional();
const optDate = z
  .union([z.iso.date(), z.literal("")])
  .transform((v) => v || null)
  .nullable()
  .optional();
const amount = (message = "Enter an amount like 25,000 or 1.2 L.") =>
  z
    .string()
    .trim()
    .max(30)
    .transform((v, c) => {
      const p = parseINR(v);
      if (p === null) {
        c.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return p;
    });
const optAmount = z
  .string()
  .trim()
  .max(30)
  .transform((v, c) => {
    if (!v) return 0n;
    const p = parseINR(v);
    if (p === null) {
      c.addIssue({ code: "custom", message: "Enter an amount like 25,000." });
      return z.NEVER;
    }
    return p;
  })
  .optional();
const percentBps = z
  .string()
  .trim()
  .transform((v, c) => {
    const b = parsePercent(v);
    if (b === null || b > 2000) {
      c.addIssue({ code: "custom", message: "Enter a rate like 2 or 1.5 (up to 20 %)." });
      return z.NEVER;
    }
    return b;
  });
const stateCode = z
  .string()
  .trim()
  .refine((v) => v in GST_STATE_CODES, "Pick a state.");
const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .transform((v) => v || null)
  .refine((v) => v === null || GSTIN.test(v), "Enter a valid 15-character GSTIN.")
  .nullable()
  .optional();

const reqText = (min: number, max: number, message: string) =>
  z.string().trim().min(min, message).max(max).pipe(noAadhaar);

const str = (v: bigint | null | undefined) => (v === null || v === undefined ? null : v.toString());

export const visibleBooking = (ctx: PolicySubject) => bookingScope(ctx, bookings.ownerId);

export async function getVisibleBooking(tx: Tx, ctx: PolicySubject, bookingId: string) {
  const [b] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), visibleBooking(ctx)))
    .limit(1);
  if (!b) throw new NotFoundError();
  return b;
}

// ---- Commission rules ----------------------------------------------------------------------------

export const commissionRuleInput = z
  .object({
    id: z.uuid().optional(),
    developerId: z.uuid().nullable().optional(),
    projectId: z.uuid().nullable().optional(),
    percent: percentBps,
    effectiveFrom: z.iso.date(),
    note: optText(200),
  })
  .refine((v) => v.developerId || v.projectId, {
    message: "Pick a developer or a project.",
    path: ["projectId"],
  });

export async function saveCommissionRule(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof commissionRuleInput>,
) {
  if (input.projectId) {
    const [p] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, input.projectId));
    if (!p) throw new NotFoundError();
  }
  if (input.developerId) {
    const [d] = await tx
      .select({ id: developers.id })
      .from(developers)
      .where(eq(developers.id, input.developerId));
    if (!d) throw new NotFoundError();
  }
  const values = {
    developerId: input.projectId ? null : (input.developerId ?? null),
    projectId: input.projectId ?? null,
    percentBps: input.percent,
    effectiveFrom: input.effectiveFrom,
    note: input.note ?? null,
  };
  if (input.id) {
    const [before] = await tx
      .select()
      .from(commissionRules)
      .where(eq(commissionRules.id, input.id));
    if (!before) throw new NotFoundError();
    await tx.update(commissionRules).set(values).where(eq(commissionRules.id, input.id));
    await record(tx, actor, {
      action: "commission_rule.update",
      entityType: "commission_rule",
      entityId: input.id,
      ...diff({ ...before, createdAt: undefined }, { ...before, ...values, createdAt: undefined }),
    });
    return { id: input.id };
  }
  const id = uuidv7();
  await tx
    .insert(commissionRules)
    .values({ id, tenantId: ctx.tenantId, createdBy: ctx.userId, ...values });
  await record(tx, actor, {
    action: "commission_rule.create",
    entityType: "commission_rule",
    entityId: id,
    after: values,
  });
  return { id };
}

export async function deleteCommissionRule(tx: Tx, actor: AuditActor, ruleId: string) {
  const [r] = await tx.delete(commissionRules).where(eq(commissionRules.id, ruleId)).returning();
  if (!r) throw new NotFoundError();
  await record(tx, actor, {
    action: "commission_rule.delete",
    entityType: "commission_rule",
    entityId: r.id,
    before: { percentBps: r.percentBps, projectId: r.projectId, developerId: r.developerId },
  });
  return { ok: true };
}

/** The rate for a booking: the project's latest effective rule, else the developer's, else 0. */
export async function resolveCommissionBps(
  tx: Tx,
  projectId: string | null,
  developerId: string | null,
  on: string,
) {
  const targets = [
    projectId ? eq(commissionRules.projectId, projectId) : undefined,
    developerId
      ? and(eq(commissionRules.developerId, developerId), isNull(commissionRules.projectId))
      : undefined,
  ].filter((x) => x !== undefined);
  if (!targets.length) return 0;
  const rows = await tx
    .select()
    .from(commissionRules)
    .where(and(or(...targets), lte(commissionRules.effectiveFrom, on)))
    .orderBy(desc(commissionRules.effectiveFrom));
  const rule = rows.find((r) => r.projectId) ?? rows[0];
  return rule?.percentBps ?? 0;
}

// ---- Bookings ------------------------------------------------------------------------------------

export const bookingInput = z.object({
  leadId: z.uuid(),
  unitId: z.uuid().nullable().optional(),
  projectId: z.uuid().nullable().optional(),
  bookedOn: z.iso.date(),
  agreementValue: amount("Enter the agreement value, e.g. 1.2 Cr."),
  /** Blank = the commission rule for the project or developer. */
  commissionPercent: z.string().trim().max(10).optional(),
  ownerId: z.uuid().nullable().optional(),
  notes: optText(1000),
  tokenAmount: optAmount,
  tokenMode: z.enum(["cheque", "neft", "rtgs", "upi", "cash", "loan", "other"]).optional(),
  tokenReference: optText(40),
});

/** Move the buyer's lead to the first "won" stage of its pipeline, if it is still open. */
async function markLeadWon(tx: Tx, ctx: Subject, actor: AuditActor, leadId: string) {
  const [l] = await tx.select().from(leads).where(eq(leads.id, leadId));
  if (!l || l.closedAt) return;
  const [won] = await tx
    .select()
    .from(pipelineStages)
    .where(and(eq(pipelineStages.pipelineId, l.pipelineId), eq(pipelineStages.category, "won")))
    .orderBy(asc(pipelineStages.position))
    .limit(1);
  if (!won) return;
  const [from] = await tx
    .select({ name: pipelineStages.name })
    .from(pipelineStages)
    .where(eq(pipelineStages.id, l.stageId));
  const now = new Date();
  await tx
    .update(leads)
    .set({
      stageId: won.id,
      stageChangedAt: now,
      closedAt: now,
      firstRespondedAt: l.firstRespondedAt ?? now,
    })
    .where(eq(leads.id, l.id));
  await addActivity(tx, ctx.tenantId, l.id, ctx.userId, "stage_changed", {
    from: from?.name ?? null,
    to: won.name,
  });
  await record(tx, actor, {
    action: "lead.stage_change",
    entityType: "lead",
    entityId: l.id,
    before: { stageId: l.stageId },
    after: { stageId: won.id, via: "booking" },
  });
}

async function setUnitStatus(
  tx: Tx,
  actor: AuditActor,
  unitId: string,
  status: "available" | "booked" | "sold",
  from: readonly ("available" | "hold" | "booked" | "sold" | "blocked")[],
) {
  const [u] = await tx
    .update(units)
    .set({ status, holdUntil: null, holdBy: null, holdNote: null })
    .where(and(eq(units.id, unitId), inArray(units.status, [...from])))
    .returning({ id: units.id, unitNumber: units.unitNumber });
  if (u)
    await record(tx, actor, {
      action: "unit.status",
      entityType: "unit",
      entityId: u.id,
      after: { status, via: "booking" },
    });
  return Boolean(u);
}

export async function createBooking(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof bookingInput>,
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  let projectId = input.projectId ?? null;
  let unitId: string | null = null;
  if (input.unitId) {
    const [u] = await tx
      .select({ id: units.id, projectId: units.projectId, status: units.status })
      .from(units)
      .where(eq(units.id, input.unitId));
    if (!u) throw new NotFoundError();
    if (!(await setUnitStatus(tx, actor, u.id, "booked", ["available", "hold"])))
      throw new ValidationError("This unit is already booked, sold or blocked.", {
        unitId: ["This unit is already booked, sold or blocked."],
      });
    unitId = u.id;
    projectId = u.projectId ?? projectId;
  }
  let developerId: string | null = null;
  if (projectId) {
    const [p] = await tx
      .select({ id: projects.id, developerId: projects.developerId })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!p) throw new NotFoundError();
    developerId = p.developerId;
  }
  const ownerId = input.ownerId ?? lead.ownerId ?? ctx.userId;
  if (ownerId !== ctx.userId) await assertActiveMember(tx, ownerId, "ownerId");
  let bps: number;
  if (input.commissionPercent) {
    const p = parsePercent(input.commissionPercent);
    if (p === null || p > 2000)
      throw new ValidationError("Enter a rate like 2 or 1.5 (up to 20 %).", {
        commissionPercent: ["Enter a rate like 2 or 1.5 (up to 20 %)."],
      });
    bps = p;
  } else {
    bps = await resolveCommissionBps(tx, projectId, developerId, input.bookedOn);
  }
  const id = uuidv7();
  const values = {
    leadId: lead.id,
    unitId,
    projectId,
    developerId,
    ownerId,
    bookedOn: input.bookedOn,
    agreementValuePaise: input.agreementValue,
    commissionBps: bps,
    commissionPaise: commissionFor(input.agreementValue, bps),
    notes: input.notes ?? null,
  };
  await tx
    .insert(bookings)
    .values({ id, tenantId: ctx.tenantId, createdBy: ctx.userId, ...values });
  if (input.tokenAmount && input.tokenAmount > 0n) {
    await tx.insert(bookingPayments).values({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      bookingId: id,
      label: "Token",
      dueOn: input.bookedOn,
      amountPaise: input.tokenAmount,
      receivedPaise: input.tokenAmount,
      receivedOn: input.bookedOn,
      mode: input.tokenMode ?? "cheque",
      reference: input.tokenReference ?? null,
    });
  }
  await record(tx, actor, {
    action: "booking.create",
    entityType: "booking",
    entityId: id,
    after: {
      ...values,
      agreementValuePaise: str(values.agreementValuePaise),
      commissionPaise: str(values.commissionPaise),
      notes: undefined,
      tokenPaise: str(input.tokenAmount ?? null),
    },
  });
  await markLeadWon(tx, ctx, actor, lead.id);
  return { id };
}

export const bookingUpdateInput = z.object({
  bookingId: z.uuid(),
  agreementValue: amount("Enter the agreement value, e.g. 1.2 Cr."),
  commissionPercent: percentBps,
  bookedOn: z.iso.date(),
  ownerId: z.uuid().nullable().optional(),
  notes: optText(1000),
});

export async function updateBooking(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof bookingUpdateInput>,
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  if (b.stage === "cancelled") throw new ValidationError("This booking is cancelled.");
  const ownerId = input.ownerId ?? b.ownerId;
  if (ownerId && ownerId !== b.ownerId) await assertActiveMember(tx, ownerId, "ownerId");
  const values = {
    agreementValuePaise: input.agreementValue,
    commissionBps: input.commissionPercent,
    commissionPaise: commissionFor(input.agreementValue, input.commissionPercent),
    bookedOn: input.bookedOn,
    ownerId,
    notes: input.notes ?? null,
  };
  await tx.update(bookings).set(values).where(eq(bookings.id, b.id));
  const view = (x: typeof values) => ({
    ...x,
    agreementValuePaise: str(x.agreementValuePaise),
    commissionPaise: str(x.commissionPaise),
    notes: undefined,
  });
  await record(tx, actor, {
    action: "booking.update",
    entityType: "booking",
    entityId: b.id,
    ...diff(view(pick(b)), view(values)),
  });
  return { id: b.id };
}

const pick = (b: typeof bookings.$inferSelect) => ({
  agreementValuePaise: b.agreementValuePaise,
  commissionBps: b.commissionBps,
  commissionPaise: b.commissionPaise,
  bookedOn: b.bookedOn,
  ownerId: b.ownerId,
  notes: b.notes,
});

export const stageInput = z.object({
  bookingId: z.uuid(),
  stage: z.enum(["booked", "agreement", "loan", "registered", "possession"]),
});

export async function setBookingStage(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof stageInput>,
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  if (b.stage === "cancelled") throw new ValidationError("This booking is cancelled.");
  if (b.stage === input.stage) return { id: b.id };
  await tx.update(bookings).set({ stage: input.stage }).where(eq(bookings.id, b.id));
  // Registration transfers the flat: the unit is sold.
  if (b.unitId && (input.stage === "registered" || input.stage === "possession"))
    await setUnitStatus(tx, actor, b.unitId, "sold", ["booked"]);
  await record(tx, actor, {
    action: "booking.stage",
    entityType: "booking",
    entityId: b.id,
    before: { stage: b.stage },
    after: { stage: input.stage },
  });
  return { id: b.id };
}

export const cancelInput = z.object({
  bookingId: z.uuid(),
  reason: reqText(2, 300, "Say why it was cancelled."),
});

export async function cancelBooking(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof cancelInput>,
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  if (b.stage === "cancelled") return { id: b.id };
  const [open] = await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(
      and(eq(invoices.bookingId, b.id), inArray(invoices.status, ["issued", "part_paid", "paid"])),
    )
    .limit(1);
  if (open) throw new ValidationError("Cancel the invoices raised for this booking first.");
  await tx
    .update(bookings)
    .set({ stage: "cancelled", cancelledAt: new Date(), cancelReason: input.reason })
    .where(eq(bookings.id, b.id));
  if (b.unitId) await setUnitStatus(tx, actor, b.unitId, "available", ["booked", "sold"]);
  await tx.delete(invoices).where(and(eq(invoices.bookingId, b.id), eq(invoices.status, "draft")));
  await record(tx, actor, {
    action: "booking.cancel",
    entityType: "booking",
    entityId: b.id,
    before: { stage: b.stage },
    after: { stage: "cancelled", reason: input.reason },
  });
  return { id: b.id };
}

// ---- Buyer payment schedule ----------------------------------------------------------------------

export const paymentInput = z.object({
  id: z.uuid().optional(),
  bookingId: z.uuid(),
  label: reqText(1, 80, "Name this payment, e.g. On agreement."),
  dueOn: optDate,
  amount: amount(),
});

export async function savePayment(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof paymentInput>,
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  if (b.stage === "cancelled") throw new ValidationError("This booking is cancelled.");
  const values = { label: input.label, dueOn: input.dueOn ?? null, amountPaise: input.amount };
  if (input.id) {
    const [before] = await tx
      .select()
      .from(bookingPayments)
      .where(and(eq(bookingPayments.id, input.id), eq(bookingPayments.bookingId, b.id)));
    if (!before) throw new NotFoundError();
    await tx.update(bookingPayments).set(values).where(eq(bookingPayments.id, before.id));
    await record(tx, actor, {
      action: "booking.payment.update",
      entityType: "booking",
      entityId: b.id,
      before: {
        paymentId: before.id,
        label: before.label,
        dueOn: before.dueOn,
        amountPaise: str(before.amountPaise),
      },
      after: { paymentId: before.id, ...values, amountPaise: str(values.amountPaise) },
    });
    return { id: before.id };
  }
  const [{ n }] = (await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(bookingPayments)
    .where(eq(bookingPayments.bookingId, b.id))) as [{ n: number }];
  const id = uuidv7();
  await tx
    .insert(bookingPayments)
    .values({ id, tenantId: ctx.tenantId, bookingId: b.id, position: n, ...values });
  await record(tx, actor, {
    action: "booking.payment.create",
    entityType: "booking",
    entityId: b.id,
    after: { paymentId: id, ...values, amountPaise: str(values.amountPaise) },
  });
  return { id };
}

export const receiveInput = z.object({
  paymentId: z.uuid(),
  amount: amount(),
  receivedOn: z.iso.date(),
  mode: z.enum(["cheque", "neft", "rtgs", "upi", "cash", "loan", "other"]),
  reference: optText(40),
});

/** Record money the buyer paid against a scheduled payment (a receipt). */
export async function receivePayment(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof receiveInput>,
) {
  const [p] = await tx
    .select()
    .from(bookingPayments)
    .where(eq(bookingPayments.id, input.paymentId));
  if (!p) throw new NotFoundError();
  await getVisibleBooking(tx, ctx, p.bookingId);
  // A receipt adds to what was already received: instalments are often paid in parts.
  const total = p.receivedPaise + input.amount;
  if (input.amount <= 0n || total > p.amountPaise)
    throw new ValidationError("That is more than is still due on this payment.", {
      amount: ["That is more than is still due on this payment."],
    });
  await tx
    .update(bookingPayments)
    .set({
      receivedPaise: total,
      receivedOn: input.receivedOn,
      mode: input.mode,
      reference: input.reference ?? null,
    })
    .where(eq(bookingPayments.id, p.id));
  await record(tx, actor, {
    action: "booking.payment.receive",
    entityType: "booking",
    entityId: p.bookingId,
    before: { paymentId: p.id, receivedPaise: str(p.receivedPaise) },
    after: {
      paymentId: p.id,
      receivedPaise: str(total),
      amountPaise: str(input.amount),
      mode: input.mode,
      receivedOn: input.receivedOn,
    },
  });
  return { id: p.id };
}

export async function deletePayment(tx: Tx, ctx: Subject, actor: AuditActor, paymentId: string) {
  const [p] = await tx.select().from(bookingPayments).where(eq(bookingPayments.id, paymentId));
  if (!p) throw new NotFoundError();
  await getVisibleBooking(tx, ctx, p.bookingId);
  await tx.delete(bookingPayments).where(eq(bookingPayments.id, p.id));
  await record(tx, actor, {
    action: "booking.payment.delete",
    entityType: "booking",
    entityId: p.bookingId,
    before: { paymentId: p.id, label: p.label, amountPaise: str(p.amountPaise) },
  });
  return { ok: true };
}

// ---- Invoices ------------------------------------------------------------------------------------

async function firmBilling(tx: Tx) {
  const [s] = await tx.select().from(tenantSettings).limit(1);
  return {
    gstin: s?.gstin ?? null,
    stateCode: s?.stateCode ?? "24",
    prefix: s?.invoicePrefix ?? "INV",
  };
}

async function invoicedSoFar(tx: Tx, bookingId: string, except?: string) {
  const [r] = await tx
    .select({ n: sql<string>`coalesce(sum(${invoices.taxablePaise}), 0)::text` })
    .from(invoices)
    .where(
      and(
        eq(invoices.bookingId, bookingId),
        ne(invoices.status, "cancelled"),
        except ? ne(invoices.id, except) : undefined,
      ),
    );
  return BigInt(r?.n ?? "0");
}

/** A draft invoice for the brokerage still to bill on a booking, addressed to its developer. */
export async function createInvoiceForBooking(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  bookingId: string,
) {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  if (b.stage === "cancelled") throw new ValidationError("This booking is cancelled.");
  if (b.commissionPaise <= 0n)
    throw new ValidationError("Set the brokerage rate on this booking first.");
  const left = b.commissionPaise - (await invoicedSoFar(tx, b.id));
  if (left <= 0n) throw new ValidationError("The full brokerage is already invoiced.");
  const firm = await firmBilling(tx);
  const [dev] = b.developerId
    ? await tx.select().from(developers).where(eq(developers.id, b.developerId))
    : [];
  const [where] = await tx
    .select({ project: projects.name, tower: towers.name, unit: units.unitNumber })
    .from(bookings)
    .leftJoin(projects, eq(projects.id, bookings.projectId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(eq(bookings.id, b.id));
  const unitLabel = [where?.project, where?.tower ? `Tower ${where.tower}` : null, where?.unit]
    .filter(Boolean)
    .join(", ");
  const pct = (b.commissionBps / 100).toFixed(2).replace(/\.?0+$/, "");
  const description = `Brokerage on sale of ${unitLabel || "unit"} (agreement value ${formatINR(b.agreementValuePaise)} @ ${pct}%)`;
  const billedState = dev?.stateCode ?? firm.stateCode;
  const id = uuidv7();
  const totals = invoiceTotals([{ amountPaise: left }], 1800, firm.stateCode, billedState);
  await tx.insert(invoices).values({
    id,
    tenantId: ctx.tenantId,
    bookingId: b.id,
    developerId: dev?.id ?? null,
    billedName: dev?.name ?? "Developer",
    billedGstin: dev?.gstin ?? null,
    billedStateCode: billedState,
    supplierGstin: firm.gstin,
    supplierStateCode: firm.stateCode,
    placeOfSupply: billedState,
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
    after: { bookingId: b.id, taxablePaise: str(left), billedName: dev?.name ?? null },
  });
  return { id };
}

export async function getInvoice(tx: Tx, ctx: Subject, invoiceId: string) {
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
  if (!inv) throw new NotFoundError();
  // Invoice staff see every invoice; others only through a booking they can see.
  if (!can(ctx, "invoice.read")) {
    if (!inv.bookingId) throw new NotFoundError();
    await getVisibleBooking(tx, ctx, inv.bookingId);
  }
  return inv;
}

export const invoiceDraftInput = z.object({
  invoiceId: z.uuid(),
  billedName: reqText(2, 120, "Enter who the invoice is for."),
  billedGstin: gstin,
  billedStateCode: stateCode,
  billedAddress: optText(300),
  placeOfSupply: stateCode,
  gstBps: z.coerce
    .number()
    .int()
    .refine((v) => [0, 500, 1200, 1800].includes(v), "Pick a GST rate."),
  sac: z
    .string()
    .trim()
    .regex(/^\d{4,8}$/, "Enter a SAC code like 997222."),
  dueDate: optDate,
  notes: optText(500),
  lines: z
    .array(z.object({ description: reqText(2, 300, "Describe this line."), amount: amount() }))
    .min(1)
    .max(10),
});

export async function saveInvoiceDraft(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof invoiceDraftInput>,
) {
  const inv = await getInvoice(tx, ctx, input.invoiceId);
  if (inv.status !== "draft") throw new ValidationError("Only drafts can be edited.");
  const lines = input.lines.map((l) => ({ description: l.description, amountPaise: l.amount }));
  const taxable = lines.reduce((s, l) => s + l.amountPaise, 0n);
  if (inv.bookingId) {
    const [b] = await tx.select().from(bookings).where(eq(bookings.id, inv.bookingId));
    const billed = await invoicedSoFar(tx, inv.bookingId, inv.id);
    if (b && billed + taxable > b.commissionPaise)
      throw new ValidationError(
        `That is more than the brokerage left to bill (${formatINR(b.commissionPaise - billed)}).`,
      );
  }
  const totals = invoiceTotals(lines, input.gstBps, inv.supplierStateCode, input.placeOfSupply);
  const values = {
    billedName: input.billedName,
    billedGstin: input.billedGstin ?? null,
    billedStateCode: input.billedStateCode,
    billedAddress: input.billedAddress ?? null,
    placeOfSupply: input.placeOfSupply,
    gstBps: input.gstBps,
    sac: input.sac,
    dueDate: input.dueDate ?? null,
    notes: input.notes ?? null,
    ...totals,
  };
  await tx.update(invoices).set(values).where(eq(invoices.id, inv.id));
  await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id));
  await tx.insert(invoiceLines).values(
    lines.map((l, i) => ({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      invoiceId: inv.id,
      position: i,
      ...l,
    })),
  );
  await record(tx, actor, {
    action: "invoice.update",
    entityType: "invoice",
    entityId: inv.id,
    before: { taxablePaise: str(inv.taxablePaise), gstBps: inv.gstBps, billedName: inv.billedName },
    after: {
      taxablePaise: str(totals.taxablePaise),
      gstBps: input.gstBps,
      billedName: input.billedName,
    },
  });
  return { id: inv.id };
}

export const issueInput = z.object({ invoiceId: z.uuid(), invoiceDate: optDate });

/**
 * Issue a draft: take the next number of the financial year. The counter row is locked FOR UPDATE,
 * so two invoices issued at once never share a number and the series has no gaps.
 */
export async function issueInvoice(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof issueInput>,
  now = new Date(),
) {
  const inv = await getInvoice(tx, ctx, input.invoiceId);
  if (inv.status !== "draft") throw new ValidationError("This invoice is already issued.");
  const firm = await firmBilling(tx);
  if (inv.gstBps > 0 && !firm.gstin)
    throw new ValidationError("Add your firm's GSTIN in Settings before issuing a GST invoice.");
  if (inv.totalPaise <= 0n) throw new ValidationError("Add an amount first.");
  const date = input.invoiceDate ?? istDateKey(now);
  const fy = financialYear(date);
  await tx
    .insert(invoiceCounters)
    .values({ tenantId: ctx.tenantId, fy, lastSeq: 0 })
    .onConflictDoNothing();
  const [counter] = await tx
    .select()
    .from(invoiceCounters)
    .where(eq(invoiceCounters.fy, fy))
    .for("update");
  const seq = (counter?.lastSeq ?? 0) + 1;
  await tx.update(invoiceCounters).set({ lastSeq: seq }).where(eq(invoiceCounters.fy, fy));
  const number = invoiceNumber(firm.prefix, fy, seq);
  const due = inv.dueDate ?? addDays(date, 15);
  await tx
    .update(invoices)
    .set({
      status: "issued",
      number,
      fy,
      seq,
      invoiceDate: date,
      dueDate: due,
      supplierGstin: firm.gstin,
      issuedAt: now,
      issuedBy: ctx.userId,
    })
    .where(eq(invoices.id, inv.id));
  await record(tx, actor, {
    action: "invoice.issue",
    entityType: "invoice",
    entityId: inv.id,
    after: { number, fy, totalPaise: str(inv.totalPaise) },
  });
  return { id: inv.id, number };
}

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function deleteDraft(tx: Tx, ctx: Subject, actor: AuditActor, invoiceId: string) {
  const inv = await getInvoice(tx, ctx, invoiceId);
  if (inv.status !== "draft")
    throw new ValidationError("Issued invoices can't be deleted. Cancel it instead.");
  await tx.delete(invoices).where(eq(invoices.id, inv.id));
  await record(tx, actor, {
    action: "invoice.delete",
    entityType: "invoice",
    entityId: inv.id,
    before: { status: "draft", taxablePaise: str(inv.taxablePaise) },
  });
  return { ok: true };
}

export const cancelInvoiceInput = z.object({
  invoiceId: z.uuid(),
  reason: reqText(2, 300, "Say why it is cancelled."),
});

export async function cancelInvoice(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof cancelInvoiceInput>,
) {
  const inv = await getInvoice(tx, ctx, input.invoiceId);
  if (inv.status === "draft") throw new ValidationError("Delete the draft instead.");
  if (inv.status === "cancelled") return { id: inv.id };
  const [paid] = await tx
    .select({ id: invoicePayments.id })
    .from(invoicePayments)
    .where(eq(invoicePayments.invoiceId, inv.id))
    .limit(1);
  if (paid)
    throw new ValidationError("This invoice has payments recorded, so it can't be cancelled.");
  // The number stays used: GST numbering keeps cancelled invoices in the series.
  await tx
    .update(invoices)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelReason: input.reason })
    .where(eq(invoices.id, inv.id));
  await record(tx, actor, {
    action: "invoice.cancel",
    entityType: "invoice",
    entityId: inv.id,
    before: { status: inv.status },
    after: { status: "cancelled", number: inv.number, reason: input.reason },
  });
  return { id: inv.id };
}

export const invoicePaymentInput = z.object({
  invoiceId: z.uuid(),
  receivedOn: z.iso.date(),
  amount: amount(),
  tds: optAmount,
  mode: z.enum(["cheque", "neft", "rtgs", "upi", "cash", "loan", "other"]),
  reference: optText(40),
});

export async function settled(tx: Tx, invoiceId: string) {
  const [r] = await tx
    .select({
      n: sql<string>`coalesce(sum(${invoicePayments.amountPaise} + ${invoicePayments.tdsPaise}), 0)::text`,
    })
    .from(invoicePayments)
    .where(eq(invoicePayments.invoiceId, invoiceId));
  return BigInt(r?.n ?? "0");
}

export async function recordInvoicePayment(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof invoicePaymentInput>,
) {
  const inv = await getInvoice(tx, ctx, input.invoiceId);
  if (inv.status !== "issued" && inv.status !== "part_paid")
    throw new ValidationError("Payments can be recorded only on issued invoices.");
  const tds = input.tds ?? 0n;
  const so = await settled(tx, inv.id);
  if (so + input.amount + tds > inv.totalPaise)
    throw new ValidationError(
      `That is more than the balance (${formatINR(inv.totalPaise - so)}).`,
      { amount: ["More than the balance."] },
    );
  const id = uuidv7();
  await tx.insert(invoicePayments).values({
    id,
    tenantId: ctx.tenantId,
    invoiceId: inv.id,
    receivedOn: input.receivedOn,
    amountPaise: input.amount,
    tdsPaise: tds,
    mode: input.mode,
    reference: input.reference ?? null,
    createdBy: ctx.userId,
  });
  const status = so + input.amount + tds >= inv.totalPaise ? "paid" : "part_paid";
  await tx.update(invoices).set({ status }).where(eq(invoices.id, inv.id));
  await record(tx, actor, {
    action: "invoice.payment",
    entityType: "invoice",
    entityId: inv.id,
    after: {
      paymentId: id,
      amountPaise: str(input.amount),
      tdsPaise: str(tds),
      mode: input.mode,
      status,
    },
  });
  return { id, status };
}

// ---- Daily nudges --------------------------------------------------------------------------------

/**
 * Remind booking owners about buyer payments due tomorrow or overdue (once a day per payment), and
 * invoice creators about invoices past their due date (once a week per invoice). No PII in the data.
 */
export async function bookingNudges(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const today = istDateKey(now);
    const tomorrow = addDays(today, 1);
    const due = await tx
      .select({
        id: bookingPayments.id,
        label: bookingPayments.label,
        bookingId: bookings.id,
        leadId: bookings.leadId,
        ownerId: bookings.ownerId,
        unit: units.unitNumber,
      })
      .from(bookingPayments)
      .innerJoin(bookings, eq(bookings.id, bookingPayments.bookingId))
      .leftJoin(units, eq(units.id, bookings.unitId))
      .where(
        and(
          ne(bookings.stage, "cancelled"),
          lte(bookingPayments.dueOn, tomorrow),
          sql`${bookingPayments.receivedPaise} < ${bookingPayments.amountPaise}`,
        ),
      );
    let payments = 0;
    for (const p of due) {
      if (!p.ownerId) continue;
      const [seen] = await tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.kind, "payment_due"),
            sql`${notifications.data}->>'paymentId' = ${p.id}`,
            gte(notifications.createdAt, new Date(now.getTime() - 20 * 3600_000)),
          ),
        )
        .limit(1);
      if (seen) continue;
      await tx.insert(notifications).values({
        id: uuidv7(),
        tenantId,
        userId: p.ownerId,
        kind: "payment_due",
        leadId: p.leadId,
        data: {
          bookingId: p.bookingId,
          paymentId: p.id,
          detail: [p.label, p.unit].filter(Boolean).join(" · "),
        },
      });
      payments++;
    }
    const overdue = await tx
      .select({ id: invoices.id, number: invoices.number, createdBy: invoices.createdBy })
      .from(invoices)
      .where(
        and(inArray(invoices.status, ["issued", "part_paid"]), sql`${invoices.dueDate} < ${today}`),
      );
    let invoicesNudged = 0;
    for (const i of overdue) {
      const [seen] = await tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.kind, "invoice_overdue"),
            sql`${notifications.data}->>'invoiceId' = ${i.id}`,
            gte(notifications.createdAt, new Date(now.getTime() - 7 * 86_400_000)),
          ),
        )
        .limit(1);
      if (seen) continue;
      await tx.insert(notifications).values({
        id: uuidv7(),
        tenantId,
        userId: i.createdBy,
        kind: "invoice_overdue",
        data: { invoiceId: i.id, detail: i.number },
      });
      invoicesNudged++;
    }
    return { payments, invoices: invoicesNudged };
  });
}
