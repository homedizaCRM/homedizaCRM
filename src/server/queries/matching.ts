import "server-only";
import { z } from "zod";
import {
  listShares,
  matchesForLead,
  matchesForUnit,
  openSharePage,
} from "@/server/domain/matching";
import { unitPriceHistory } from "@/server/domain/price-news";
import { defineQuery } from "@/server/ops/define";
import { can, canSeeOwners } from "@/server/policy";

/** Units that fit a lead, with reasons, plus the links already shared with them. */
export const leadMatches = defineQuery({
  name: "matches.forLead",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: async ({ tx, ctx, input }) => {
    const m = await matchesForLead(tx, ctx, input.leadId);
    return {
      ...m,
      shares: await listShares(tx, ctx, input.leadId),
      can: { share: can(ctx, "lead.update") && can(ctx, "inventory.read") },
    };
  },
});
export type LeadMatchData = Awaited<ReturnType<typeof leadMatches.run>>;

/** Open leads (in the user's lead scope) that fit a unit. */
export const unitMatches = defineQuery({
  name: "matches.forUnit",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ unitId: z.uuid() }),
  probe: (b) => ({ unitId: b.unitId }),
  handler: async ({ tx, ctx, input }) => {
    const m = await matchesForUnit(tx, ctx, input.unitId);
    // M37: the sale price's history (no personal data).
    const priceHistory = await unitPriceHistory(tx, input.unitId);
    return { ...m, priceHistory, can: { leads: can(ctx, "lead.read"), owners: canSeeOwners(ctx) } };
  },
});
export type UnitMatchData = Awaited<ReturnType<typeof unitMatches.run>>;

/** The public share page. */
export const sharePage = defineQuery({
  name: "shares.open",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120) }),
  probe: null,
  probeExemptReason:
    "Public share page. The tenant comes only from the server-verified share token (blind-index lookup inside that tenant under RLS); returns no buyer details. Covered by test/db/matching.test.ts.",
  rateLimit: { limit: 60, windowSeconds: 60, by: "ip" },
  handler: ({ input, meta }) => openSharePage(input.token, meta),
});
