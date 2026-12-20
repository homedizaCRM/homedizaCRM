"use server";
import { z } from "zod";
import {
  channelSettingsInput,
  extendRegistration,
  markPaidInput,
  markPayoutPaid,
  payoutRateInput,
  profileInput,
  releaseInput,
  releaseRegistration,
  saveChannelSettings,
  saveProfile,
  setPayoutRate,
} from "@/server/domain/channel-partners";
import { defineAction } from "@/server/ops/define";

// ---- Channel partner portal (M19): the firm's side -------------------------------------------------

export const saveChannelSettingsAction = defineAction({
  name: "channelPartners.settings",
  auth: "tenant",
  permission: "channel.manage",
  input: channelSettingsInput,
  // Settings belong to the caller's own firm: there is no id of B to aim at.
  probe: null,
  probeExemptReason: "Writes only the caller's own firm settings row (tenant from the session).",
  handler: ({ tx, ctx, input, actor }) => saveChannelSettings(tx, ctx.tenantId, actor, input),
});

export const saveChannelProfileAction = defineAction({
  name: "channelPartners.saveProfile",
  auth: "tenant",
  permission: "channel.manage",
  input: profileInput,
  probe: (b) => ({
    userId: b.channelPartnerUserId,
    firmName: "Hijacked",
    reraNumber: "",
    payoutPercent: "5",
  }),
  handler: ({ tx, ctx, input, actor }) => saveProfile(tx, ctx.tenantId, actor, input),
});

export const releaseRegistrationAction = defineAction({
  name: "channelRegistrations.release",
  auth: "tenant",
  permission: "channel.manage",
  input: releaseInput,
  probe: (b) => ({ id: b.channelRegistrationId, reason: "Probe release" }),
  handler: ({ tx, input, actor }) => releaseRegistration(tx, actor, input),
});

export const extendRegistrationAction = defineAction({
  name: "channelRegistrations.extend",
  auth: "tenant",
  permission: "channel.manage",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.channelRegistrationId }),
  handler: ({ tx, input, actor }) => extendRegistration(tx, actor, input.id),
});

export const markPayoutPaidAction = defineAction({
  name: "channelPayouts.markPaid",
  auth: "tenant",
  permission: "channel.payout",
  input: markPaidInput,
  probe: (b) => ({ id: b.channelPayoutId, paidOn: "2026-12-01", reference: "PROBE" }),
  handler: ({ tx, input, actor }) => markPayoutPaid(tx, actor, input),
});

export const setPayoutRateAction = defineAction({
  name: "channelPayouts.setRate",
  auth: "tenant",
  permission: "channel.manage",
  input: payoutRateInput,
  probe: (b) => ({ id: b.channelPayoutId, payoutPercent: "5" }),
  handler: ({ tx, input, actor }) => setPayoutRate(tx, actor, input),
});
