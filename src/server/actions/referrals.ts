"use server";
import { z } from "zod";
import {
  attachInput,
  attachReferral,
  cancelReward,
  cancelRewardInput,
  ensureReferrer,
  payReward,
  payRewardInput,
  referralSettingsInput,
  removeReferral,
  revokeReferrer,
  setReferralSettings,
  submitReferral,
  submitReferralInput,
} from "@/server/domain/referrals";
import { env } from "@/server/env";
import { defineAction } from "@/server/ops/define";

/** The lead's buyer gets a code and a private link to send friends. */
export const referralLinkAction = defineAction({
  name: "referral.link",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) =>
    ensureReferrer(tx, ctx, actor, input.leadId, env().APP_URL),
});

export const referralRevokeAction = defineAction({
  name: "referral.revoke",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ referrerId: z.uuid() }),
  probe: (b) => ({ referrerId: b.referrerId }),
  handler: ({ tx, ctx, input, actor }) => revokeReferrer(tx, ctx, actor, input.referrerId),
});

/** Staff typed the referring buyer's code on a lead. */
export const referralAttachAction = defineAction({
  name: "referral.attach",
  auth: "tenant",
  permission: "lead.update",
  input: attachInput,
  probe: (b) => ({ leadId: b.leadId, code: b.referralCode }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => attachReferral(tx, ctx, actor, input),
});

export const referralRemoveAction = defineAction({
  name: "referral.remove",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.referredLeadId }),
  handler: ({ tx, ctx, input, actor }) => removeReferral(tx, ctx, actor, input.leadId),
});

export const rewardPayAction = defineAction({
  name: "referral.rewardPay",
  auth: "tenant",
  permission: "referral.payout",
  input: payRewardInput,
  probe: (b) => ({ rewardId: b.referralRewardId, paidOn: "2026-01-15" }),
  handler: ({ tx, input, actor }) => payReward(tx, actor, input),
});

export const rewardCancelAction = defineAction({
  name: "referral.rewardCancel",
  auth: "tenant",
  permission: "referral.payout",
  input: cancelRewardInput,
  probe: (b) => ({ rewardId: b.referralRewardId, reason: "Probe" }),
  handler: ({ tx, input, actor }) => cancelReward(tx, actor, input),
});

export const referralSettingsAction = defineAction({
  name: "referral.settings",
  auth: "tenant",
  permission: "settings.manage",
  input: referralSettingsInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own firm settings (tenant from the session, RLS).",
  handler: ({ tx, ctx, input, actor }) => setReferralSettings(tx, ctx.tenantId, actor, input),
});

/** A friend filled a buyer's referral form. */
export const referralSubmitAction = defineAction({
  name: "referral.submit",
  auth: "public",
  input: submitReferralInput,
  probe: null,
  probeExemptReason:
    "Public referral form. The firm comes only from the server-verified referral token (blind-index lookup inside that firm under RLS); covered by test/db/referrals.test.ts.",
  rateLimit: { limit: 10, windowSeconds: 600, by: "ip" },
  handler: ({ input, meta }) => submitReferral(input, meta),
});
