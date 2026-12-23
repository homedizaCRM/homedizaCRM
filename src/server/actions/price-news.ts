"use server";
import { sendAlertInput, sendPriceAlert } from "@/server/domain/price-news";
import { scheduleMessage } from "@/server/jobs/messages";
import { defineAction } from "@/server/ops/define";

/** Tell picked buyers a project's price news on WhatsApp (marketing template, consent checked). */
export const sendPriceAlertAction = defineAction({
  name: "priceNews.send",
  auth: "tenant",
  permission: "lead.update",
  input: sendAlertInput,
  probe: (b) => ({
    projectId: b.projectId,
    kind: "rise_coming",
    headline: "Prices go up soon",
    effectiveOn: "2099-01-01",
    templateId: b.templateId,
    leadIds: [b.leadId],
  }),
  rateLimit: { limit: 20, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const r = await sendPriceAlert(tx, ctx, actor, input);
    for (const id of r.messageIds) await scheduleMessage(ctx.tenantId, id);
    return { sent: r.sent, skipped: r.skipped };
  },
});
