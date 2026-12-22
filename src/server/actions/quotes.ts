"use server";
import { after } from "next/server";
import {
  createQuote,
  previewQuote,
  quoteIdInput,
  quoteInput,
  sendQuote,
  sendQuoteInput,
  withdrawQuote,
} from "@/server/domain/quotes";
import { env } from "@/server/env";
import { scheduleMessage } from "@/server/jobs/messages";
import { defineAction } from "@/server/ops/define";

export const previewQuoteAction = defineAction({
  name: "quotes.preview",
  auth: "tenant",
  readOnly: true,
  permission: "lead.update",
  input: quoteInput,
  rateLimit: { limit: 300, windowSeconds: 600 },
  probe: (b) => ({ leadId: b.leadId, unitId: b.unitId }),
  handler: ({ tx, ctx, input }) => previewQuote(tx, ctx, input),
});

export const createQuoteAction = defineAction({
  name: "quotes.create",
  auth: "tenant",
  permission: "lead.update",
  input: quoteInput,
  rateLimit: { limit: 60, windowSeconds: 600 },
  probe: (b) => ({ leadId: b.leadId, unitId: b.unitId }),
  handler: ({ tx, ctx, input, actor }) => createQuote(tx, ctx, actor, input, env().APP_URL),
});

export const withdrawQuoteAction = defineAction({
  name: "quotes.withdraw",
  auth: "tenant",
  permission: "lead.update",
  input: quoteIdInput,
  probe: (b) => ({ quoteId: b.quoteId }),
  handler: ({ tx, ctx, input, actor }) => withdrawQuote(tx, ctx, actor, input),
});

export const sendQuoteAction = defineAction({
  name: "quotes.send",
  auth: "tenant",
  permission: "lead.update",
  input: sendQuoteInput,
  rateLimit: { limit: 30, windowSeconds: 3600 },
  probe: (b) => [
    { via: "email", quoteId: b.quoteId },
    { via: "whatsapp", quoteId: b.quoteId, templateId: b.templateId },
  ],
  handler: async ({ tx, ctx, input, actor }) => {
    const r = await sendQuote(tx, ctx, actor, input, env().APP_URL);
    if (r.messageId) await scheduleMessage(ctx.tenantId, r.messageId);
    const mail = r.email;
    if (mail)
      after(async () => {
        const { sendEmail } = await import("@/server/notify");
        await sendEmail(mail).catch(() => console.error("[quotes] email failed"));
      });
    return { ok: true };
  },
});
