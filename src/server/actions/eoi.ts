"use server";
import {
  convertEoi,
  eoiConvertInput,
  eoiInput,
  eoiRefundInput,
  eoiSettingsInput,
  eoiUpdateInput,
  recordEoi,
  refundEoi,
  saveEoiSettings,
  updateEoi,
} from "@/server/domain/eoi";
import { defineAction } from "@/server/ops/define";

const prefs = { bhk: [3], towerId: null, floorBand: "any" as const, budgetMax: "", notes: "" };

export const recordEoiAction = defineAction({
  name: "eoi.create",
  auth: "tenant",
  permission: "eoi.manage",
  input: eoiInput,
  probe: (b) => ({
    leadId: b.leadId,
    projectId: b.projectId,
    token: "1 L",
    paidOn: "2026-12-01",
    mode: "cheque",
    reference: "",
    ...prefs,
  }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => recordEoi(tx, ctx, actor, input),
});

export const updateEoiAction = defineAction({
  name: "eoi.update",
  auth: "tenant",
  permission: "eoi.manage",
  input: eoiUpdateInput,
  probe: (b) => ({
    eoiId: b.eoiId,
    token: "2 L",
    paidOn: "2026-12-01",
    mode: "upi",
    reference: "",
    ...prefs,
  }),
  handler: ({ tx, ctx, input, actor }) => updateEoi(tx, ctx, actor, input),
});

export const refundEoiAction = defineAction({
  name: "eoi.refund",
  auth: "tenant",
  permission: "booking.manage",
  input: eoiRefundInput,
  probe: (b) => ({ eoiId: b.eoiId, refundedOn: "2026-12-10", amount: "", reference: "" }),
  handler: ({ tx, ctx, input, actor }) => refundEoi(tx, ctx, actor, input),
});

export const convertEoiAction = defineAction({
  name: "eoi.convert",
  auth: "tenant",
  permission: "booking.manage",
  input: eoiConvertInput,
  probe: (b) => ({
    eoiId: b.eoiId,
    unitId: b.unitId,
    bookedOn: "2026-12-10",
    agreementValue: "1 Cr",
    outOfTurn: true,
  }),
  handler: ({ tx, ctx, input, actor }) => convertEoi(tx, ctx, actor, input),
});

export const eoiSettingsAction = defineAction({
  name: "eoi.settings",
  auth: "tenant",
  permission: "inventory.manage",
  input: eoiSettingsInput,
  probe: (b) => ({ projectId: b.projectId, open: true, token: "1 L", launchOn: "2027-02-01" }),
  handler: ({ tx, input, actor }) => saveEoiSettings(tx, actor, input),
});
