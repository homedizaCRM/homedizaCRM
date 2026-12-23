"use server";
import { z } from "zod";
import {
  advanceDeal,
  advanceInput,
  cancelDeal,
  cancelDealInput,
  createInvoiceForDeal,
  dealInput,
  dealInvoiceInput,
  dealUpdateInput,
  makeOffer,
  offerInput,
  papersInput,
  respondInput,
  respondToOffer,
  setPaper,
  startDeal,
  takeCounter,
  updateDeal,
  withdrawOffer,
} from "@/server/domain/resale";
import { defineAction } from "@/server/ops/define";

export const makeOfferAction = defineAction({
  name: "resale.offer.make",
  auth: "tenant",
  permission: "lead.update",
  input: offerInput,
  probe: (b) => ({ unitId: b.resaleUnitId, leadId: b.leadId, amount: "80 L" }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => makeOffer(tx, ctx, actor, input, new Date()),
});

export const respondOfferAction = defineAction({
  name: "resale.offer.respond",
  auth: "tenant",
  permission: "owner.manage",
  input: respondInput,
  probe: (b) => [
    { offerId: b.resaleOfferId, answer: "decline" },
    { offerId: b.resaleOfferId, answer: "counter", counter: "89 L" },
  ],
  handler: ({ tx, ctx, input, actor }) => respondToOffer(tx, ctx, actor, input, new Date()),
});

export const takeCounterAction = defineAction({
  name: "resale.offer.takeCounter",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ offerId: z.uuid() }),
  probe: (b) => ({ offerId: b.resaleOfferId }),
  handler: ({ tx, ctx, input, actor }) => takeCounter(tx, ctx, actor, input.offerId, new Date()),
});

export const withdrawOfferAction = defineAction({
  name: "resale.offer.withdraw",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ offerId: z.uuid() }),
  probe: (b) => ({ offerId: b.resaleOfferId }),
  handler: ({ tx, ctx, input, actor }) => withdrawOffer(tx, ctx, actor, input.offerId, new Date()),
});

export const startDealAction = defineAction({
  name: "resale.deal.start",
  auth: "tenant",
  permission: "owner.manage",
  input: dealInput,
  probe: (b) => ({ offerId: b.resaleAcceptedOfferId, tokenOn: "2026-12-01" }),
  handler: ({ tx, ctx, input, actor }) => startDeal(tx, ctx, actor, input, new Date()),
});

export const updateDealAction = defineAction({
  name: "resale.deal.update",
  auth: "tenant",
  permission: "owner.manage",
  input: dealUpdateInput,
  probe: (b) => ({ dealId: b.resaleDealId, price: "88 L", tokenOn: "2026-11-25" }),
  handler: ({ tx, ctx, input, actor }) => updateDeal(tx, ctx, actor, input),
});

export const dealPaperAction = defineAction({
  name: "resale.deal.paper",
  auth: "tenant",
  permission: "owner.manage",
  input: papersInput,
  probe: (b) => ({ dealId: b.resaleDealId, paper: "index_ii", doneOn: "2026-12-01" }),
  handler: ({ tx, ctx, input, actor }) => setPaper(tx, ctx, actor, input, new Date()),
});

export const advanceDealAction = defineAction({
  name: "resale.deal.advance",
  auth: "tenant",
  permission: "owner.manage",
  input: advanceInput,
  probe: (b) => ({ dealId: b.resaleDealId, on: "2026-12-01" }),
  handler: ({ tx, ctx, input, actor }) => advanceDeal(tx, ctx, actor, input, new Date()),
});

export const cancelDealAction = defineAction({
  name: "resale.deal.cancel",
  auth: "tenant",
  permission: "owner.manage",
  input: cancelDealInput,
  probe: (b) => ({ dealId: b.resaleDealId, reason: "Loan not sanctioned" }),
  handler: ({ tx, ctx, input, actor }) => cancelDeal(tx, ctx, actor, input, new Date()),
});

export const createDealInvoiceAction = defineAction({
  name: "invoices.createForDeal",
  auth: "tenant",
  permission: "invoice.manage",
  input: dealInvoiceInput,
  probe: (b) => ({ dealId: b.resaleDealId, side: "seller" }),
  handler: ({ tx, ctx, input, actor }) => createInvoiceForDeal(tx, ctx, actor, input),
});
