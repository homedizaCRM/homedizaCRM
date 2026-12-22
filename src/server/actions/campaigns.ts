"use server";
import { after } from "next/server";
import { z } from "zod";
import {
  campaignInput,
  cancelCampaign,
  confirmUnsubscribe,
  deleteCampaign,
  deleteSpend,
  previewAudience,
  previewInput,
  runCampaign,
  saveCampaign,
  sendCampaign,
  sendInput,
  setSpend,
  spendInput,
} from "@/server/domain/campaigns";
import { defineAction } from "@/server/ops/define";

/** How many people a set of filters picks (counts and a few names, in the caller's lead scope). */
export const previewCampaignAction = defineAction({
  name: "campaigns.preview",
  auth: "tenant",
  permission: "campaign.manage",
  input: previewInput,
  probe: () => ({ channel: "email", audience: { view: "all" } }),
  rateLimit: { limit: 240, windowSeconds: 600 },
  handler: ({ tx, ctx, input }) => previewAudience(tx, ctx, input),
});

export const saveCampaignAction = defineAction({
  name: "campaigns.save",
  auth: "tenant",
  permission: "campaign.manage",
  input: campaignInput,
  probe: (b) => ({
    campaignId: b.campaignId,
    name: "Probe campaign",
    channel: "email",
    audience: {},
    emailSubject: "Probe",
    emailBody: "Probe body text",
  }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => saveCampaign(tx, ctx, actor, input),
});

export const deleteCampaignAction = defineAction({
  name: "campaigns.delete",
  auth: "tenant",
  permission: "campaign.manage",
  input: z.object({ campaignId: z.uuid() }),
  probe: (b) => ({ campaignId: b.campaignId }),
  handler: ({ tx, ctx, input, actor }) => deleteCampaign(tx, ctx, actor, input.campaignId),
});

export const sendCampaignAction = defineAction({
  name: "campaigns.send",
  auth: "tenant",
  permission: "campaign.manage",
  input: sendInput,
  probe: (b) => ({ campaignId: b.campaignId, sendOn: null }),
  // Sending reaches many buyers at once: a few campaigns an hour is plenty.
  rateLimit: { limit: 10, windowSeconds: 3600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const r = await sendCampaign(tx, ctx, actor, input);
    if (r.now) {
      const tenantId = ctx.tenantId;
      try {
        // After the response (and the commit): send what fits now; the worker or the daily run
        // carries on with the rest.
        after(() => runCampaign(tenantId, r.id).then(() => undefined));
      } catch {
        // Outside a request (tests): the caller runs it.
      }
    }
    return r;
  },
});

export const cancelCampaignAction = defineAction({
  name: "campaigns.cancel",
  auth: "tenant",
  permission: "campaign.manage",
  input: z.object({ campaignId: z.uuid() }),
  probe: (b) => ({ campaignId: b.campaignId }),
  handler: ({ tx, ctx, input, actor }) => cancelCampaign(tx, ctx, actor, input.campaignId),
});

export const setSpendAction = defineAction({
  name: "adspend.set",
  auth: "tenant",
  permission: "adspend.manage",
  input: spendInput,
  // Writes only inside the caller's firm (RLS); the line is found by month, source and label.
  probe: () => ({ month: "2026-12", source: "social", label: "Probe ads", amount: "1" }),
  handler: ({ tx, ctx, input, actor }) => setSpend(tx, ctx, actor, input),
});

export const deleteSpendAction = defineAction({
  name: "adspend.delete",
  auth: "tenant",
  permission: "adspend.manage",
  input: z.object({ spendId: z.uuid() }),
  probe: (b) => ({ spendId: b.adSpendId }),
  handler: ({ tx, input, actor }) => deleteSpend(tx, actor, input.spendId),
});

export const unsubscribeAction = defineAction({
  name: "campaigns.unsubscribe",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120) }),
  probe: null,
  probeExemptReason:
    "Public stop-emails link. The firm comes only from the server-verified token (blind-index lookup inside that firm under RLS); it withdraws marketing consent for that one person. Covered by test/db/campaigns.test.ts.",
  rateLimit: { limit: 20, windowSeconds: 900, by: "ip" },
  handler: ({ input, meta }) => confirmUnsubscribe(input.token, meta),
});
