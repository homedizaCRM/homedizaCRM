import "server-only";
import { z } from "zod";
import {
  leadReferral,
  referralPage,
  referralSettings,
  referralsOverview,
  rewardsList,
} from "@/server/domain/referrals";
import { env } from "@/server/env";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";
import { REWARD_STATUSES } from "@/lib/referrals";

/** Referrers and referred friends in the caller's lead scope. */
export const referralsQuery = defineQuery({
  name: "referral.list",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const s = await referralSettings(tx);
    return {
      ...(await referralsOverview(tx, ctx)),
      settings: { ...s, amountPaise: s.amountPaise.toString() },
      can: {
        settings: can(ctx, "settings.manage"),
        pay: can(ctx, "referral.payout"),
      },
    };
  },
});
export type ReferralsData = Awaited<ReturnType<typeof referralsQuery.run>>;

/** Rewards owed and paid, for whoever pays them. */
export const rewardsQuery = defineQuery({
  name: "referral.rewards",
  auth: "tenant",
  permission: "referral.payout",
  input: z.object({ status: z.enum(REWARD_STATUSES).optional() }),
  probe: () => ({}),
  handler: ({ tx, input }) => rewardsList(tx, input.status),
});
export type RewardsData = Awaited<ReturnType<typeof rewardsQuery.run>>;

/** The lead page card. */
export const leadReferralQuery = defineQuery({
  name: "referral.lead",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: ({ tx, ctx, input }) => leadReferral(tx, ctx, input.leadId, env().APP_URL),
});
export type LeadReferralData = Awaited<ReturnType<typeof leadReferralQuery.run>>;

/** The public referral page: firm name and the referrer's first name only. */
export const referralPageQuery = defineQuery({
  name: "referral.page",
  auth: "public",
  input: z.object({ token: z.string().min(10).max(120) }),
  probe: null,
  probeExemptReason:
    "Public referral page. The firm comes only from the server-verified referral token; returns the firm name and the referrer's first name, no contact details.",
  rateLimit: { limit: 60, windowSeconds: 60, by: "ip" },
  handler: ({ input }) => referralPage(input.token),
});
