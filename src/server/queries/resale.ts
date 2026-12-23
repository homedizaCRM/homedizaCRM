import "server-only";
import { z } from "zod";
import { dealView, offersForLead, offersForUnit, resaleBoard } from "@/server/domain/resale";
import { defineQuery } from "@/server/ops/define";

/** M46: offers on one resale flat (seller side). */
export const unitOffersQuery = defineQuery({
  name: "resale.unit",
  auth: "tenant",
  permission: "owner.read",
  input: z.object({ unitId: z.uuid() }),
  probe: (b) => ({ unitId: b.resaleUnitId }),
  handler: ({ tx, ctx, input }) => offersForUnit(tx, ctx, input.unitId),
});
export type UnitOffersData = Awaited<ReturnType<typeof unitOffersQuery.run>>;

/** M46: a buyer's offers, and resale flats they could offer on. */
export const leadOffersQuery = defineQuery({
  name: "resale.lead",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: ({ tx, ctx, input }) => offersForLead(tx, ctx, input.leadId),
});
export type LeadOffersData = Awaited<ReturnType<typeof leadOffersQuery.run>>;

/** M46: Inventory → Resale deals. */
export const resaleBoardQuery = defineQuery({
  name: "resale.board",
  auth: "tenant",
  permission: "owner.read",
  input: z.object({}),
  probe: null,
  probeExemptReason:
    "Lists the caller's own firm's offers and deals (tenant from the session); the per-record lookups are probed.",
  handler: ({ tx, ctx }) => resaleBoard(tx, ctx),
});
export type ResaleBoardData = Awaited<ReturnType<typeof resaleBoardQuery.run>>;

/** M46: one resale deal. */
export const resaleDealQuery = defineQuery({
  name: "resale.deal",
  auth: "tenant",
  permission: "owner.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.resaleDealId }),
  handler: ({ tx, ctx, input }) => dealView(tx, ctx, input.id),
});
export type ResaleDealData = Awaited<ReturnType<typeof resaleDealQuery.run>>;
