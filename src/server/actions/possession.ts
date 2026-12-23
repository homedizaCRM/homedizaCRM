"use server";
import { z } from "zod";
import {
  addSnag,
  buyerAcceptSnag,
  buyerReportSnag,
  buyerSnagInput,
  checklistItemInput,
  deleteSnag,
  handOver,
  handOverInput,
  possessionInput,
  savePossession,
  setChecklistItem,
  setSnagStatus,
  snagInput,
  snagStatusInput,
  undoHandOver,
} from "@/server/domain/possession";
import { readBuyerCookie } from "@/server/http/buyer-cookie";
import { defineAction } from "@/server/ops/define";

// ---- Staff ---------------------------------------------------------------------------------------

export const possessionSaveAction = defineAction({
  name: "possession.save",
  auth: "tenant",
  permission: "booking.manage",
  input: possessionInput,
  probe: (b) => ({
    bookingId: b.bookingId,
    possessionOn: "2027-03-01",
    offerOn: null,
    inspectionOn: null,
    notes: null,
  }),
  handler: ({ tx, ctx, input, actor }) => savePossession(tx, ctx, actor, input),
});

export const possessionChecklistAction = defineAction({
  name: "possession.checklist",
  auth: "tenant",
  permission: "booking.manage",
  input: checklistItemInput,
  probe: (b) => ({ bookingId: b.bookingId, item: "possession_letter", doneOn: "2026-12-01" }),
  handler: ({ tx, ctx, input, actor }) => setChecklistItem(tx, ctx, actor, input),
});

export const possessionHandOverAction = defineAction({
  name: "possession.handOver",
  auth: "tenant",
  permission: "booking.manage",
  input: handOverInput,
  probe: (b) => ({ bookingId: b.bookingId, handedOverOn: "2026-12-01", keysCount: 2 }),
  handler: ({ tx, ctx, input, actor }) => handOver(tx, ctx, actor, input),
});

export const possessionUndoAction = defineAction({
  name: "possession.undoHandOver",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ bookingId: z.uuid() }),
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: ({ tx, ctx, input, actor }) => undoHandOver(tx, ctx, actor, input.bookingId),
});

export const snagAddAction = defineAction({
  name: "snag.add",
  auth: "tenant",
  permission: "booking.manage",
  input: snagInput,
  probe: (b) => ({ bookingId: b.bookingId, room: "kitchen", description: "Tap leaks" }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => addSnag(tx, ctx, actor, input),
});

export const snagStatusAction = defineAction({
  name: "snag.status",
  auth: "tenant",
  permission: "booking.manage",
  input: snagStatusInput,
  probe: (b) => ({ snagId: b.snagId, status: "fixed" }),
  handler: ({ tx, ctx, input, actor }) => setSnagStatus(tx, ctx, actor, input),
});

export const snagDeleteAction = defineAction({
  name: "snag.delete",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ snagId: z.uuid() }),
  probe: (b) => ({ snagId: b.snagId }),
  handler: ({ tx, ctx, input, actor }) => deleteSnag(tx, ctx, actor, input.snagId),
});

// ---- The buyer (public; the firm comes only from the server-verified token) ------------------------

const token = z.string().min(40).max(120);
const PUBLIC_REASON =
  "Public buyer page. The firm comes only from the server-verified token (blind-index lookup inside that firm under RLS), a session made for that link is required, and only snags of that link's booking are read or changed. Covered by test/db/possession.test.ts.";

export const buyerSnagAction = defineAction({
  name: "buyerPortal.reportSnag",
  auth: "public",
  input: buyerSnagInput.extend({ token }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 20, windowSeconds: 900, by: "ip" },
  handler: async ({ input, meta }) =>
    buyerReportSnag(
      input.token,
      await readBuyerCookie(),
      { room: input.room, description: input.description },
      meta,
    ),
});

export const buyerAcceptSnagAction = defineAction({
  name: "buyerPortal.acceptSnag",
  auth: "public",
  input: z.object({ token, snagId: z.uuid() }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 30, windowSeconds: 900, by: "ip" },
  handler: async ({ input, meta }) =>
    buyerAcceptSnag(input.token, await readBuyerCookie(), input.snagId, meta),
});
