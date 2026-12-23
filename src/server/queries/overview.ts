import "server-only";
import { z } from "zod";
import { firmOverview } from "@/server/domain/overview";
import { defineQuery } from "@/server/ops/define";
import { ForbiddenError } from "@/server/ops/errors";
import { can, canSeeFirmOverview } from "@/server/policy";

/** The owner dashboard: the whole firm on one screen, for people who see every lead. */
export const overviewQuery = defineQuery({
  name: "overview.firm",
  auth: "tenant",
  permission: "report.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    if (!canSeeFirmOverview(ctx)) throw new ForbiddenError();
    return {
      ...(await firmOverview(tx, ctx)),
      can: {
        bookings: can(ctx, "booking.read"),
        collections: can(ctx, "invoice.read"),
        partners: can(ctx, "channel.payout"),
        referrals: can(ctx, "referral.payout"),
        incentives: can(ctx, "incentive.manage"),
      },
    };
  },
});
export type OverviewData = Awaited<ReturnType<typeof overviewQuery.run>>;
