import "server-only";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import {
  contacts,
  invoiceLines,
  invoices,
  leads,
  resaleDeals,
  resaleOffers,
  units,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, canSaveListing, ForbiddenError, type PolicySubject } from "@/server/policy";
import { formatDate, formatINR, istDateKey } from "@/lib/format";
import { invoiceTotals } from "@/lib/invoice";
import {
  LIVE_OFFER,
  nextStep,
  TITLE_PAPERS,
  type DealStatus,
  type OfferStatus,
} from "@/lib/resale";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";
import { firmBilling, markLeadWon } from "./bookings";
import { getUnitRow, money, optText, requiredMoney } from "./inventory";
import { addActivity, getVisibleLead, leadVisible } from "./leads";
import { getVisibleOwner } from "./owners";

type Subject = PolicySubject & { tenantId: string };
const seller = alias(contacts, "resale_seller");
const buyerContact = alias(contacts, "resale_buyer");

/**
 * Resale offers and deals (M46). A buyer's agent records an offer on an owner's resale flat from
 * the buyer's lead (lead scope); whoever manages owner listings (`owner.manage`, the owner
 * visible) counters, accepts or declines it, and starts the deal from an accepted offer. The flat
 * is blocked while a deal runs and sold on registration; cancelling puts it back on the market.
 * Brokerage is agreed from each side and billed on its own GST invoice, like leases.
 */

const day = (message: string) => z.iso.date({ error: message });
const today = (now: Date) => istDateKey(now);
const rupees = (p: bigint | null) => (p === null ? null : Number(p / 100n));
export const unitLabel = (u: {
  society: string | null;
  unitNumber: string;
  locality?: string | null;
}) => [u.society, u.unitNumber, u.locality].filter(Boolean).join(" · ");

/** The seller side may act: they manage owner listings and can see this owner. */
async function assertSellerSide(tx: Tx, ctx: Subject, ownerId: string) {
  if (!canSaveListing(ctx, "resale")) throw new ForbiddenError("owner.manage");
  await getVisibleOwner(tx, ctx, ownerId);
}

async function resaleUnit(tx: Tx, unitId: string) {
  const u = await getUnitRow(tx, unitId);
  if (u.listingKind !== "resale" || !u.ownerId) throw new NotFoundError();
  return u as typeof u & { ownerId: string };
}

async function offerRow(tx: Tx, offerId: string) {
  const [o] = await tx.select().from(resaleOffers).where(eq(resaleOffers.id, offerId)).limit(1);
  if (!o) throw new NotFoundError();
  return o;
}

async function liveDealFor(tx: Tx, unitId: string) {
  const [d] = await tx
    .select({ id: resaleDeals.id })
    .from(resaleDeals)
    .where(and(eq(resaleDeals.unitId, unitId), ne(resaleDeals.status, "cancelled")))
    .limit(1);
  return d ?? null;
}

async function setUnitStatus(
  tx: Tx,
  actor: AuditActor,
  unitId: string,
  from: string,
  to: "available" | "blocked" | "sold",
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
    after: { status: to, via: "resale" },
  });
}

// ---- Offers ---------------------------------------------------------------------------------------

export const offerInput = z.object({
  unitId: z.uuid({ error: "Pick the flat." }),
  leadId: z.uuid({ error: "Pick the buyer." }),
  amount: requiredMoney,
  validTill: z
    .union([z.iso.date(), z.literal("")])
    .transform((v) => v || null)
    .nullable()
    .default(null),
  note: optText(500),
});

/** A buyer's offer on a resale flat, from their lead. One live offer per buyer per flat. */
export async function makeOffer(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof offerInput>,
  now: Date,
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  if (lead.closedAt) throw new ValidationError("This lead is closed. Reopen it to make an offer.");
  const u = await resaleUnit(tx, input.unitId);
  if (u.status !== "available")
    throw new ValidationError("This flat is not on the market right now.");
  if (input.validTill && input.validTill < today(now))
    throw new ValidationError("Pick a date from today.", {
      validTill: ["Pick a date from today."],
    });
  const [live] = await tx
    .select({ id: resaleOffers.id })
    .from(resaleOffers)
    .where(
      and(
        eq(resaleOffers.unitId, u.id),
        eq(resaleOffers.leadId, lead.id),
        inArray(resaleOffers.status, [...LIVE_OFFER]),
      ),
    );
  if (live)
    throw new ValidationError(
      "This buyer already has an offer on this flat. Withdraw it to make a new one.",
    );
  const id = uuidv7();
  await tx.insert(resaleOffers).values({
    id,
    tenantId: ctx.tenantId,
    unitId: u.id,
    leadId: lead.id,
    amountPaise: input.amount,
    validTill: input.validTill,
    note: input.note ?? null,
    offeredOn: today(now),
    createdBy: ctx.userId,
  });
  await record(tx, actor, {
    action: "resale.offer.create",
    entityType: "resale_offer",
    entityId: id,
    after: {
      unitId: u.id,
      leadId: lead.id,
      amountRupees: rupees(input.amount),
      askingRupees: rupees(u.pricePaise),
      validTill: input.validTill,
    },
  });
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "resale", {
    event: "offer_made",
    unit: unitLabel(u),
    amountPaise: input.amount.toString(),
    offerId: id,
  });
  return { id };
}

export const respondInput = z.discriminatedUnion("answer", [
  z.object({ offerId: z.uuid(), answer: z.literal("counter"), counter: requiredMoney }),
  z.object({ offerId: z.uuid(), answer: z.literal("accept") }),
  z.object({ offerId: z.uuid(), answer: z.literal("decline") }),
]);

/** The seller's answer: counter with a price, accept (the amount on the table) or decline. */
export async function respondToOffer(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof respondInput>,
  now: Date,
) {
  const o = await offerRow(tx, input.offerId);
  const u = await resaleUnit(tx, o.unitId);
  await assertSellerSide(tx, ctx, u.ownerId);
  if (!LIVE_OFFER.includes(o.status)) throw new ValidationError("This offer is already closed.");
  let status: OfferStatus;
  let set: Partial<typeof resaleOffers.$inferInsert>;
  if (input.answer === "counter") {
    if (input.counter <= o.amountPaise)
      throw new ValidationError("A counter is higher than the buyer's offer.", {
        counter: ["A counter is higher than the buyer's offer."],
      });
    status = "countered";
    set = { status, counterPaise: input.counter };
  } else if (input.answer === "accept") {
    if (await liveDealFor(tx, u.id))
      throw new ValidationError("This flat already has a deal running.");
    status = "accepted";
    set = { status, decidedOn: today(now) };
  } else {
    status = "declined";
    set = { status, decidedOn: today(now) };
  }
  await tx.update(resaleOffers).set(set).where(eq(resaleOffers.id, o.id));
  const agreed = input.answer === "accept" ? (o.counterPaise ?? o.amountPaise) : null;
  await record(tx, actor, {
    action: `resale.offer.${input.answer}`,
    entityType: "resale_offer",
    entityId: o.id,
    before: { status: o.status, counterRupees: rupees(o.counterPaise) },
    after: {
      status,
      counterRupees: input.answer === "counter" ? rupees(input.counter) : rupees(o.counterPaise),
      agreedRupees: rupees(agreed),
    },
  });
  await addActivity(tx, ctx.tenantId, o.leadId, ctx.userId, "resale", {
    event: input.answer === "counter" ? "countered" : status,
    unit: unitLabel(u),
    amountPaise: (input.answer === "counter"
      ? input.counter
      : (agreed ?? o.amountPaise)
    ).toString(),
    offerId: o.id,
  });
  return { status };
}

/**
 * The buyer takes the seller's counter (their agent records it): the offer is accepted at the
 * counter price.
 */
export async function takeCounter(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  offerId: string,
  now: Date,
) {
  const o = await offerRow(tx, offerId);
  await getVisibleLead(tx, ctx, o.leadId);
  if (o.status !== "countered" || o.counterPaise === null)
    throw new ValidationError("There is no counter to take on this offer.");
  const u = await resaleUnit(tx, o.unitId);
  if (await liveDealFor(tx, u.id))
    throw new ValidationError("This flat already has a deal running.");
  await tx
    .update(resaleOffers)
    .set({ status: "accepted", amountPaise: o.counterPaise, decidedOn: today(now) })
    .where(eq(resaleOffers.id, o.id));
  await record(tx, actor, {
    action: "resale.offer.take_counter",
    entityType: "resale_offer",
    entityId: o.id,
    before: { status: o.status, amountRupees: rupees(o.amountPaise) },
    after: { status: "accepted", amountRupees: rupees(o.counterPaise) },
  });
  await addActivity(tx, ctx.tenantId, o.leadId, ctx.userId, "resale", {
    event: "accepted",
    unit: unitLabel(u),
    amountPaise: o.counterPaise.toString(),
    offerId: o.id,
  });
  return { status: "accepted" as const };
}

/** The buyer pulls their offer back. */
export async function withdrawOffer(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  offerId: string,
  now: Date,
) {
  const o = await offerRow(tx, offerId);
  await getVisibleLead(tx, ctx, o.leadId);
  if (!LIVE_OFFER.includes(o.status) && o.status !== "accepted")
    throw new ValidationError("This offer is already closed.");
  const [deal] = await tx
    .select({ id: resaleDeals.id })
    .from(resaleDeals)
    .where(and(eq(resaleDeals.offerId, o.id), ne(resaleDeals.status, "cancelled")));
  if (deal) throw new ValidationError("A deal runs on this offer. Cancel the deal instead.");
  const u = await getUnitRow(tx, o.unitId);
  await tx
    .update(resaleOffers)
    .set({ status: "withdrawn", decidedOn: today(now) })
    .where(eq(resaleOffers.id, o.id));
  await record(tx, actor, {
    action: "resale.offer.withdraw",
    entityType: "resale_offer",
    entityId: o.id,
    before: { status: o.status },
    after: { status: "withdrawn" },
  });
  await addActivity(tx, ctx.tenantId, o.leadId, ctx.userId, "resale", {
    event: "withdrawn",
    unit: unitLabel(u),
    amountPaise: o.amountPaise.toString(),
    offerId: o.id,
  });
  return { status: "withdrawn" as const };
}

// ---- Deals ----------------------------------------------------------------------------------------

export const dealInput = z.object({
  offerId: z.uuid(),
  price: money.optional(),
  token: money.optional(),
  tokenOn: day("Pick the day the token was paid."),
  agreementOn: z
    .union([z.iso.date(), z.literal("")])
    .transform((v) => v || null)
    .nullable()
    .default(null),
  brokerageSeller: money.optional(),
  brokerageBuyer: money.optional(),
  notes: optText(2000),
});

/**
 * Start the deal from an accepted offer: the flat is blocked, other live offers on it are declined,
 * and the buyer's lead is won.
 */
export async function startDeal(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof dealInput>,
  now: Date,
) {
  const o = await offerRow(tx, input.offerId);
  const u = await resaleUnit(tx, o.unitId);
  await assertSellerSide(tx, ctx, u.ownerId);
  const lead = await getVisibleLead(tx, ctx, o.leadId);
  if (o.status !== "accepted") throw new ValidationError("Accept the offer first.");
  if (await liveDealFor(tx, u.id))
    throw new ValidationError("This flat already has a deal running.");
  if (u.status === "sold" || u.status === "rented")
    throw new ValidationError("This flat is no longer on the market.");
  const price = input.price ?? o.counterPaise ?? o.amountPaise;
  const token = input.token ?? 0n;
  if (token > price)
    throw new ValidationError("The token can't be more than the price.", {
      token: ["The token can't be more than the price."],
    });
  if (input.tokenOn > today(now))
    throw new ValidationError("The token day can't be in the future.", {
      tokenOn: ["The token day can't be in the future."],
    });
  const id = uuidv7();
  const values = {
    pricePaise: price,
    tokenPaise: token,
    tokenOn: input.tokenOn,
    agreementOn: input.agreementOn,
    brokerageSellerPaise: input.brokerageSeller ?? 0n,
    brokerageBuyerPaise: input.brokerageBuyer ?? 0n,
  };
  await tx.insert(resaleDeals).values({
    id,
    tenantId: ctx.tenantId,
    unitId: u.id,
    ownerId: u.ownerId,
    leadId: lead.id,
    offerId: o.id,
    agentId: lead.ownerId ?? ctx.userId,
    status: input.agreementOn ? "agreement" : "token",
    notes: input.notes ?? null,
    createdBy: ctx.userId,
    ...values,
  });
  await record(tx, actor, {
    action: "resale.deal.create",
    entityType: "resale_deal",
    entityId: id,
    after: {
      unitId: u.id,
      leadId: lead.id,
      offerId: o.id,
      priceRupees: rupees(price),
      tokenRupees: rupees(token),
      tokenOn: input.tokenOn,
      agreementOn: input.agreementOn,
      brokerageSellerRupees: rupees(values.brokerageSellerPaise),
      brokerageBuyerRupees: rupees(values.brokerageBuyerPaise),
    },
  });
  await setUnitStatus(tx, actor, u.id, u.status, "blocked");
  // Other buyers' live offers on this flat are closed.
  const others = await tx
    .update(resaleOffers)
    .set({ status: "declined", decidedOn: today(now) })
    .where(
      and(
        eq(resaleOffers.unitId, u.id),
        ne(resaleOffers.id, o.id),
        inArray(resaleOffers.status, [...LIVE_OFFER, "accepted"]),
      ),
    )
    .returning({
      id: resaleOffers.id,
      leadId: resaleOffers.leadId,
      amountPaise: resaleOffers.amountPaise,
    });
  for (const x of others) {
    await record(tx, actor, {
      action: "resale.offer.decline",
      entityType: "resale_offer",
      entityId: x.id,
      after: { status: "declined", via: "deal" },
    });
    await addActivity(tx, ctx.tenantId, x.leadId, ctx.userId, "resale", {
      event: "sold_to_other",
      unit: unitLabel(u),
      amountPaise: x.amountPaise.toString(),
      offerId: x.id,
    });
  }
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "resale", {
    event: "deal_started",
    unit: unitLabel(u),
    amountPaise: price.toString(),
    dealId: id,
  });
  await markLeadWon(tx, ctx, actor, lead.id, "resale");
  return { id, declined: others.length };
}

/** A deal the subject may see: its seller must be visible (owner.read). */
export async function getVisibleDeal(tx: Tx, ctx: Subject, dealId: string) {
  const [d] = await tx.select().from(resaleDeals).where(eq(resaleDeals.id, dealId)).limit(1);
  if (!d) throw new NotFoundError();
  await getVisibleOwner(tx, ctx, d.ownerId);
  return d;
}

async function manageableDeal(tx: Tx, ctx: Subject, dealId: string) {
  const d = await getVisibleDeal(tx, ctx, dealId);
  if (!canSaveListing(ctx, "resale")) throw new ForbiddenError("owner.manage");
  if (d.status === "cancelled") throw new ValidationError("This deal was cancelled.");
  return d;
}

export const dealUpdateInput = z.object({
  dealId: z.uuid(),
  price: requiredMoney,
  token: money.optional(),
  tokenOn: day("Pick the day the token was paid."),
  agreementOn: z
    .union([z.iso.date(), z.literal("")])
    .transform((v) => v || null)
    .nullable()
    .default(null),
  registrationOn: z
    .union([z.iso.date(), z.literal("")])
    .transform((v) => v || null)
    .nullable()
    .default(null),
  brokerageSeller: money.optional(),
  brokerageBuyer: money.optional(),
  notes: optText(2000),
});

/** Change the price, token, planned dates, brokerage and notes. Status moves with `advanceDeal`. */
export async function updateDeal(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof dealUpdateInput>,
) {
  const d = await manageableDeal(tx, ctx, input.dealId);
  const token = input.token ?? 0n;
  if (token > input.price)
    throw new ValidationError("The token can't be more than the price.", {
      token: ["The token can't be more than the price."],
    });
  const seller = input.brokerageSeller ?? 0n;
  const buyer = input.brokerageBuyer ?? 0n;
  for (const [side, v] of [
    ["seller", seller],
    ["buyer", buyer],
  ] as const) {
    const billed = await invoicedForDeal(tx, d.id, side);
    if (v < billed)
      throw new ValidationError(
        `${formatINR(billed)} is already invoiced to the ${side}. Cancel that invoice first.`,
        { [side === "seller" ? "brokerageSeller" : "brokerageBuyer"]: ["Already invoiced."] },
      );
  }
  const values = {
    pricePaise: input.price,
    tokenPaise: token,
    tokenOn: input.tokenOn,
    agreementOn: input.agreementOn,
    registrationOn: input.registrationOn,
    brokerageSellerPaise: seller,
    brokerageBuyerPaise: buyer,
    notes: input.notes ?? null,
  };
  await tx.update(resaleDeals).set(values).where(eq(resaleDeals.id, d.id));
  const audit = (v: typeof values) => ({
    priceRupees: rupees(v.pricePaise),
    tokenRupees: rupees(v.tokenPaise),
    tokenOn: v.tokenOn,
    agreementOn: v.agreementOn,
    registrationOn: v.registrationOn,
    brokerageSellerRupees: rupees(v.brokerageSellerPaise),
    brokerageBuyerRupees: rupees(v.brokerageBuyerPaise),
    notesChars: v.notes?.length ?? 0,
  });
  await record(tx, actor, {
    action: "resale.deal.update",
    entityType: "resale_deal",
    entityId: d.id,
    before: audit(d),
    after: audit(values),
  });
  return { id: d.id };
}

export const papersInput = z.object({
  dealId: z.uuid(),
  paper: z.enum(TITLE_PAPERS),
  doneOn: z.iso.date().nullable(),
});

/** Tick or untick a title paper. */
export async function setPaper(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof papersInput>,
  now: Date,
) {
  const d = await manageableDeal(tx, ctx, input.dealId);
  if (input.doneOn && input.doneOn > today(now))
    throw new ValidationError("That day is in the future.");
  const papers = { ...d.papers };
  if (input.doneOn) papers[input.paper] = input.doneOn;
  else delete papers[input.paper];
  await tx.update(resaleDeals).set({ papers }).where(eq(resaleDeals.id, d.id));
  await record(tx, actor, {
    action: "resale.deal.paper",
    entityType: "resale_deal",
    entityId: d.id,
    before: { [input.paper]: d.papers[input.paper] ?? null },
    after: { [input.paper]: input.doneOn },
  });
  return { done: Object.keys(papers).length };
}

export const advanceInput = z.object({
  dealId: z.uuid(),
  on: day("Pick the day."),
});

/**
 * Move the deal one step: token → agreement (banakhat signed) → registered (sale deed registered;
 * the flat is sold and leaves the market).
 */
export async function advanceDeal(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof advanceInput>,
  now: Date,
) {
  const d = await manageableDeal(tx, ctx, input.dealId);
  const to = nextStep(d.status);
  if (!to) throw new ValidationError("This deal is already registered.");
  if (input.on > today(now))
    throw new ValidationError("That day is in the future.", { on: ["That day is in the future."] });
  if (input.on < d.tokenOn)
    throw new ValidationError("That is before the token was paid.", {
      on: ["That is before the token was paid."],
    });
  const set: Partial<typeof resaleDeals.$inferInsert> =
    to === "agreement"
      ? { status: to, agreementOn: input.on }
      : { status: to, registrationOn: input.on };
  await tx.update(resaleDeals).set(set).where(eq(resaleDeals.id, d.id));
  await record(tx, actor, {
    action: "resale.deal.advance",
    entityType: "resale_deal",
    entityId: d.id,
    before: { status: d.status },
    after: { status: to, on: input.on },
  });
  const u = await getUnitRow(tx, d.unitId);
  if (to === "registered") {
    await setUnitStatus(tx, actor, u.id, u.status, "sold");
    await addActivity(tx, ctx.tenantId, d.leadId, ctx.userId, "resale", {
      event: "registered",
      unit: unitLabel(u),
      amountPaise: d.pricePaise.toString(),
      dealId: d.id,
      on: input.on,
    });
  } else {
    await addActivity(tx, ctx.tenantId, d.leadId, ctx.userId, "resale", {
      event: "agreement",
      unit: unitLabel(u),
      amountPaise: d.pricePaise.toString(),
      dealId: d.id,
      on: input.on,
    });
  }
  return { status: to as DealStatus };
}

export const cancelDealInput = z.object({
  dealId: z.uuid(),
  reason: z.string().trim().min(2, "Say why, e.g. Loan not sanctioned.").max(200).pipe(noAadhaar),
});

/** Cancel a deal that is not registered: the flat goes back on the market. */
export async function cancelDeal(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof cancelDealInput>,
  now: Date,
) {
  const d = await manageableDeal(tx, ctx, input.dealId);
  if (d.status === "registered")
    throw new ValidationError("A registered sale can't be cancelled here.");
  await tx
    .update(resaleDeals)
    .set({ status: "cancelled", cancelledOn: today(now), cancelReason: input.reason })
    .where(eq(resaleDeals.id, d.id));
  await record(tx, actor, {
    action: "resale.deal.cancel",
    entityType: "resale_deal",
    entityId: d.id,
    before: { status: d.status },
    after: { status: "cancelled", reasonChars: input.reason.length },
  });
  const u = await getUnitRow(tx, d.unitId);
  await setUnitStatus(tx, actor, u.id, u.status, "available");
  await addActivity(tx, ctx.tenantId, d.leadId, ctx.userId, "resale", {
    event: "cancelled",
    unit: unitLabel(u),
    amountPaise: d.pricePaise.toString(),
    dealId: d.id,
  });
  return { id: d.id };
}

// ---- Brokerage invoices ---------------------------------------------------------------------------

export const DEAL_SIDE_CAP = {
  seller: "brokerageSellerPaise",
  buyer: "brokerageBuyerPaise",
} as const;

/** Brokerage already invoiced (not cancelled) on one side of a deal. */
export async function invoicedForDeal(
  tx: Tx,
  dealId: string,
  side: "seller" | "buyer",
  except?: string,
) {
  const [r] = await tx
    .select({ n: sql<string>`coalesce(sum(${invoices.taxablePaise}), 0)::text` })
    .from(invoices)
    .where(
      and(
        eq(invoices.resaleDealId, dealId),
        eq(invoices.resaleSide, side),
        ne(invoices.status, "cancelled"),
        except ? ne(invoices.id, except) : undefined,
      ),
    );
  return BigInt(r?.n ?? "0");
}

export const dealInvoiceInput = z.object({
  dealId: z.uuid(),
  side: z.enum(["seller", "buyer"]),
});

/**
 * A draft GST invoice for the brokerage still to bill on one side of a deal: to the seller, or to
 * the buyer. Same numbering, PDF and payments as other invoices; place of supply defaults to the
 * firm's state, editable on the draft.
 */
export async function createInvoiceForDeal(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof dealInvoiceInput>,
) {
  const d = await getVisibleDeal(tx, ctx, input.dealId);
  if (d.status === "cancelled") throw new ValidationError("This deal was cancelled.");
  const agreed = d[DEAL_SIDE_CAP[input.side]];
  if (agreed <= 0n)
    throw new ValidationError("No brokerage was agreed from this side. Edit the deal first.");
  const left = agreed - (await invoicedForDeal(tx, d.id, input.side));
  if (left <= 0n) throw new ValidationError("This brokerage is already invoiced.");
  const [names] = await tx
    .select({
      seller: seller.name,
      buyer: buyerContact.name,
      society: units.society,
      unitNumber: units.unitNumber,
      locality: units.locality,
    })
    .from(resaleDeals)
    .innerJoin(units, eq(units.id, resaleDeals.unitId))
    .innerJoin(seller, eq(seller.id, resaleDeals.ownerId))
    .innerJoin(leads, eq(leads.id, resaleDeals.leadId))
    .innerJoin(buyerContact, eq(buyerContact.id, leads.contactId))
    .where(eq(resaleDeals.id, d.id));
  const home = unitLabel({
    society: names?.society ?? null,
    unitNumber: names?.unitNumber ?? "",
    locality: names?.locality ?? null,
  });
  const description = `Brokerage on resale of ${home || "flat"} (sale price ${formatINR(d.pricePaise)}, token ${formatDate(d.tokenOn)})`;
  const firm = await firmBilling(tx);
  const id = uuidv7();
  const totals = invoiceTotals([{ amountPaise: left }], 1800, firm.stateCode, firm.stateCode);
  await tx.insert(invoices).values({
    id,
    tenantId: ctx.tenantId,
    resaleDealId: d.id,
    resaleSide: input.side,
    billedName: names?.[input.side] ?? "—",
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
    after: { resaleDealId: d.id, side: input.side, taxablePaise: left.toString() },
  });
  return { id };
}

// ---- Reading --------------------------------------------------------------------------------------

export type OfferRow = {
  id: string;
  unitId: string;
  unit: string;
  askingPaise: bigint | null;
  leadId: string;
  /** Null when the buyer's lead is outside the viewer's lead scope. */
  buyerName: string | null;
  amountPaise: bigint;
  counterPaise: bigint | null;
  status: OfferStatus;
  offeredOn: string;
  validTill: string | null;
  decidedOn: string | null;
  note: string | null;
  dealId: string | null;
};

async function offerRows(tx: Tx, ctx: Subject, where: ReturnType<typeof and>) {
  const rows = await tx
    .select({
      id: resaleOffers.id,
      unitId: resaleOffers.unitId,
      society: units.society,
      unitNumber: units.unitNumber,
      locality: units.locality,
      askingPaise: units.pricePaise,
      leadId: resaleOffers.leadId,
      buyer: contacts.name,
      inScope: sql<boolean>`${leadVisible(ctx)}`,
      amountPaise: resaleOffers.amountPaise,
      counterPaise: resaleOffers.counterPaise,
      status: resaleOffers.status,
      offeredOn: resaleOffers.offeredOn,
      validTill: resaleOffers.validTill,
      decidedOn: resaleOffers.decidedOn,
      note: resaleOffers.note,
      dealId: sql<
        string | null
      >`(SELECT d.id FROM resale_deals d WHERE d.offer_id = ${resaleOffers.id} AND d.status <> 'cancelled' LIMIT 1)`,
    })
    .from(resaleOffers)
    .innerJoin(units, eq(units.id, resaleOffers.unitId))
    .innerJoin(leads, eq(leads.id, resaleOffers.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(where)
    .orderBy(desc(resaleOffers.offeredOn), desc(resaleOffers.createdAt))
    .limit(200);
  return rows.map((r): OfferRow => ({
    id: r.id,
    unitId: r.unitId,
    unit: unitLabel(r),
    askingPaise: r.askingPaise,
    leadId: r.leadId,
    buyerName: r.inScope ? r.buyer : null,
    amountPaise: r.amountPaise,
    counterPaise: r.counterPaise,
    status: r.status,
    offeredOn: r.offeredOn,
    validTill: r.validTill,
    decidedOn: r.decidedOn,
    note: r.inScope ? r.note : null,
    dealId: r.dealId,
  }));
}

/** Offers on one flat, for the seller side. */
export async function offersForUnit(tx: Tx, ctx: Subject, unitId: string) {
  const u = await resaleUnit(tx, unitId);
  await getVisibleOwner(tx, ctx, u.ownerId);
  return {
    unit: {
      id: u.id,
      label: unitLabel(u),
      askingPaise: u.pricePaise,
      status: u.status,
    },
    offers: await offerRows(tx, ctx, and(eq(resaleOffers.unitId, u.id))),
    deal: await liveDealFor(tx, u.id),
    can: { respond: canSaveListing(ctx, "resale") },
  };
}

/** Offers a buyer made, and the resale flats on the market they could offer on. */
export async function offersForLead(tx: Tx, ctx: Subject, leadId: string) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const offers = await offerRows(tx, ctx, and(eq(resaleOffers.leadId, lead.id)));
  const flats = await tx
    .select({
      id: units.id,
      society: units.society,
      unitNumber: units.unitNumber,
      locality: units.locality,
      pricePaise: units.pricePaise,
      bhk: units.bhk,
    })
    .from(units)
    .where(and(eq(units.listingKind, "resale"), eq(units.status, "available")))
    .orderBy(asc(units.locality), asc(units.society))
    .limit(200);
  const deals = await tx
    .select({ id: resaleDeals.id, status: resaleDeals.status, unitId: resaleDeals.unitId })
    .from(resaleDeals)
    .where(eq(resaleDeals.leadId, lead.id));
  return {
    offers,
    flats: flats.map((f) => ({
      id: f.id,
      label: unitLabel(f),
      pricePaise: f.pricePaise,
      bhk: f.bhk,
    })),
    deals: can(ctx, "owner.read") ? deals : [],
    closed: !!lead.closedAt,
  };
}

/** Inventory → Resale deals: live offers and every deal, for the seller side (owner.read). */
export async function resaleBoard(tx: Tx, ctx: Subject) {
  if (!can(ctx, "owner.read")) throw new ForbiddenError("owner.read");
  // Live offers, and accepted ones that have no deal yet.
  const offers = (
    await offerRows(tx, ctx, and(inArray(resaleOffers.status, [...LIVE_OFFER, "accepted"])))
  ).filter((o) => !o.dealId);
  const deals = await dealRows(tx, ctx);
  const live = deals.filter((d) => d.status !== "cancelled" && d.status !== "registered");
  return {
    offers,
    deals,
    kpis: {
      liveOffers: offers.filter((o) => o.status !== "accepted").length,
      running: live.length,
      runningPaise: live.reduce((s, d) => s + d.pricePaise, 0n),
      brokeragePaise: deals
        .filter((d) => d.status !== "cancelled")
        .reduce((s, d) => s + d.brokerageSellerPaise + d.brokerageBuyerPaise, 0n),
    },
    can: { manage: canSaveListing(ctx, "resale"), invoice: can(ctx, "invoice.manage") },
  };
}

export type DealRow = Awaited<ReturnType<typeof dealRows>>[number];

async function dealRows(tx: Tx, ctx: Subject, dealId?: string) {
  const rows = await tx
    .select({
      id: resaleDeals.id,
      status: resaleDeals.status,
      unitId: resaleDeals.unitId,
      society: units.society,
      unitNumber: units.unitNumber,
      locality: units.locality,
      bhk: units.bhk,
      askingPaise: units.pricePaise,
      ownerId: resaleDeals.ownerId,
      sellerName: seller.name,
      leadId: resaleDeals.leadId,
      buyer: buyerContact.name,
      inScope: sql<boolean>`${leadVisible(ctx)}`,
      agentName: users.name,
      pricePaise: resaleDeals.pricePaise,
      tokenPaise: resaleDeals.tokenPaise,
      tokenOn: resaleDeals.tokenOn,
      agreementOn: resaleDeals.agreementOn,
      registrationOn: resaleDeals.registrationOn,
      brokerageSellerPaise: resaleDeals.brokerageSellerPaise,
      brokerageBuyerPaise: resaleDeals.brokerageBuyerPaise,
      papers: resaleDeals.papers,
      notes: resaleDeals.notes,
      cancelledOn: resaleDeals.cancelledOn,
      cancelReason: resaleDeals.cancelReason,
    })
    .from(resaleDeals)
    .innerJoin(units, eq(units.id, resaleDeals.unitId))
    .innerJoin(seller, eq(seller.id, resaleDeals.ownerId))
    .innerJoin(leads, eq(leads.id, resaleDeals.leadId))
    .innerJoin(buyerContact, eq(buyerContact.id, leads.contactId))
    .leftJoin(users, eq(users.id, resaleDeals.agentId))
    .where(dealId ? eq(resaleDeals.id, dealId) : undefined)
    .orderBy(desc(resaleDeals.tokenOn), desc(resaleDeals.createdAt))
    .limit(300);
  return rows.map(({ society, unitNumber, locality, buyer, inScope, ...r }) => ({
    ...r,
    unit: unitLabel({ society, unitNumber, locality }),
    buyerName: inScope ? buyer : null,
  }));
}

/** One deal's page. */
export async function dealView(tx: Tx, ctx: Subject, dealId: string) {
  const d = await getVisibleDeal(tx, ctx, dealId);
  const [row] = await dealRows(tx, ctx, d.id);
  if (!row) throw new NotFoundError();
  const invs = await tx
    .select({
      id: invoices.id,
      number: invoices.number,
      status: invoices.status,
      side: invoices.resaleSide,
      taxablePaise: invoices.taxablePaise,
      totalPaise: invoices.totalPaise,
      invoiceDate: invoices.invoiceDate,
    })
    .from(invoices)
    .where(eq(invoices.resaleDealId, d.id))
    .orderBy(desc(invoices.createdAt));
  const left = async (side: "seller" | "buyer") =>
    d[DEAL_SIDE_CAP[side]] - (await invoicedForDeal(tx, d.id, side));
  return {
    deal: row,
    invoices: invs,
    leftPaise: { seller: await left("seller"), buyer: await left("buyer") },
    can: {
      manage: canSaveListing(ctx, "resale") && d.status !== "cancelled",
      invoice: can(ctx, "invoice.manage") && d.status !== "cancelled",
    },
  };
}

// ---- Privacy --------------------------------------------------------------------------------------

/** Erasure: free text on offers and deals of these leads (as buyer) or this owner (as seller). */
export async function eraseResaleText(tx: Tx, leadIds: string[], ownerId: string | null) {
  let n = 0;
  if (leadIds.length) {
    n += (
      await tx
        .update(resaleOffers)
        .set({ note: null })
        .where(and(inArray(resaleOffers.leadId, leadIds), sql`${resaleOffers.note} is not null`))
        .returning({ id: resaleOffers.id })
    ).length;
    n += (
      await tx
        .update(resaleDeals)
        .set({ notes: null, cancelReason: null })
        .where(inArray(resaleDeals.leadId, leadIds))
        .returning({ id: resaleDeals.id })
    ).length;
  }
  if (ownerId) {
    n += (
      await tx
        .update(resaleDeals)
        .set({ notes: null, cancelReason: null })
        .where(eq(resaleDeals.ownerId, ownerId))
        .returning({ id: resaleDeals.id })
    ).length;
    n += (
      await tx
        .update(resaleOffers)
        .set({ note: null })
        .where(
          and(
            inArray(
              resaleOffers.unitId,
              tx.select({ id: units.id }).from(units).where(eq(units.ownerId, ownerId)),
            ),
            sql`${resaleOffers.note} is not null`,
          ),
        )
        .returning({ id: resaleOffers.id })
    ).length;
  }
  return n;
}
