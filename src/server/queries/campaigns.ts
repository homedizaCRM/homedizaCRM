import "server-only";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  adRoi,
  campaignDetail,
  campaignList,
  marketingTemplates,
  openUnsubscribe,
  roiInput,
} from "@/server/domain/campaigns";
import { ensureDefaultPipeline } from "@/server/domain/leads";
import { memberships, users } from "@/server/db/schema";
import { defineQuery } from "@/server/ops/define";
import { can, canSeeAdRoi, recordScope } from "@/server/policy";

/** The Campaigns tab: the firm's campaigns and what the editor needs. */
export const campaignsPageQuery = defineQuery({
  name: "campaigns.page",
  auth: "tenant",
  permission: "campaign.manage",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const pipeline = await ensureDefaultPipeline(tx, ctx.tenantId);
    return {
      campaigns: await campaignList(tx, ctx),
      templates: await marketingTemplates(tx),
      stages: pipeline.stages.map((s) => ({ id: s.id, name: s.name, category: s.category })),
      // Owner filter: the people whose leads the sender can see anyway.
      members:
        recordScope(ctx) === "own"
          ? []
          : await tx
              .select({ userId: memberships.userId, name: users.name })
              .from(memberships)
              .innerJoin(users, eq(users.id, memberships.userId))
              .where(eq(memberships.status, "active"))
              .orderBy(asc(users.name)),
    };
  },
});
export type CampaignsPageData = Awaited<ReturnType<typeof campaignsPageQuery.run>>;

export const campaignDetailQuery = defineQuery({
  name: "campaigns.detail",
  auth: "tenant",
  permission: "campaign.manage",
  input: z.object({ campaignId: z.uuid() }),
  probe: (b) => ({ campaignId: b.campaignId }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await campaignDetail(tx, ctx, input.campaignId)),
    templates: await marketingTemplates(tx),
  }),
});
export type CampaignDetailData = Awaited<ReturnType<typeof campaignDetailQuery.run>>;

/** Ad spend lines for the months picked, and (firm-wide viewers) what the spend brought. */
export const adRoiQuery = defineQuery({
  name: "adspend.roi",
  auth: "tenant",
  permission: "report.read",
  input: roiInput,
  probe: () => ({ from: "2026-12", to: "2026-12" }),
  handler: async ({ tx, ctx, input }) => {
    const roi = await adRoi(tx, ctx, input);
    const full = canSeeAdRoi(ctx);
    return {
      spends: roi.spends,
      sources: full ? roi.sources : [],
      total: full ? roi.total : null,
      can: { roi: full, spend: can(ctx, "adspend.manage") },
    };
  },
});
export type AdRoiData = Awaited<ReturnType<typeof adRoiQuery.run>>;

/** The public stop-emails page. */
export const unsubscribePageQuery = defineQuery({
  name: "campaigns.unsubscribePage",
  auth: "public",
  input: z.object({ token: z.string().min(1).max(200) }),
  probe: null,
  probeExemptReason:
    "Public stop-emails page. The firm comes only from the server-verified token (blind-index lookup inside that firm under RLS); it shows the firm's name only. Covered by test/db/campaigns.test.ts.",
  rateLimit: { limit: 60, windowSeconds: 60, by: "ip" },
  handler: ({ input }) => openUnsubscribe(input.token),
});
