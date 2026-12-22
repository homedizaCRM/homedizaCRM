"use server";
import { after } from "next/server";
import { z } from "zod";
import {
  acceptPaper,
  createPaper,
  declinePaper,
  resetPaperTemplate,
  savePaperTemplate,
  sendPaper,
  sendPaperCode,
  withdrawPaper,
} from "@/server/domain/booking-papers";
import { env } from "@/server/env";
import { readBuyerCookie } from "@/server/http/buyer-cookie";
import { sendEmail, sendSms } from "@/server/notify";
import { defineAction } from "@/server/ops/define";
import {
  ACCEPT_CODE_MINUTES,
  PAPER_KINDS,
  declineReason,
  paperTemplateInput,
} from "@/lib/booking-papers";

// ---- Staff ---------------------------------------------------------------------------------------

export const createPaperAction = defineAction({
  name: "papers.create",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ bookingId: z.uuid(), kind: z.enum(PAPER_KINDS) }),
  rateLimit: { limit: 60, windowSeconds: 3600 },
  probe: (b) => ({ bookingId: b.bookingId, kind: "allotment_letter" as const }),
  handler: ({ tx, ctx, input, actor }) => createPaper(tx, ctx, actor, input),
});

export const sendPaperAction = defineAction({
  name: "papers.send",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ paperId: z.uuid() }),
  rateLimit: { limit: 60, windowSeconds: 3600 },
  probe: (b) => ({ paperId: b.paperId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const r = await sendPaper(tx, ctx, actor, input.paperId, env().APP_URL);
    const mail = r.mail;
    if (mail) after(() => sendEmail(mail).catch(() => console.error("[papers] email failed")));
    return { id: r.id, emailed: !!mail };
  },
});

export const withdrawPaperAction = defineAction({
  name: "papers.withdraw",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ paperId: z.uuid() }),
  probe: (b) => ({ paperId: b.paperId }),
  handler: ({ tx, ctx, input, actor }) => withdrawPaper(tx, ctx, actor, input.paperId),
});

export const savePaperTemplateAction = defineAction({
  name: "papers.template.save",
  auth: "tenant",
  permission: "settings.manage",
  input: paperTemplateInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own firm template row (tenant from the session).",
  handler: ({ tx, ctx, input, actor }) => savePaperTemplate(tx, ctx, actor, input),
});

export const resetPaperTemplateAction = defineAction({
  name: "papers.template.reset",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ kind: z.enum(PAPER_KINDS) }),
  probe: null,
  probeExemptReason: "Deletes only the caller's own firm template row (tenant from the session).",
  handler: ({ tx, ctx, input, actor }) => resetPaperTemplate(tx, ctx, actor, input.kind),
});

// ---- The buyer (public; the firm comes only from the server-verified token) ------------------------

const token = z.string().min(40).max(120);
const PUBLIC_REASON =
  "Public buyer page. The firm comes only from the server-verified token (blind-index lookup inside that firm under RLS), a session made for that link is required, and only papers of that link's booking answer. Covered by test/db/booking-papers.test.ts.";

export const sendPaperCodeAction = defineAction({
  name: "buyerPortal.paperCode",
  auth: "public",
  input: z.object({ token, paperId: z.uuid() }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 6, windowSeconds: 900, by: "ip" },
  handler: async ({ input, meta }) => {
    const r = await sendPaperCode(
      input.token,
      await readBuyerCookie(),
      input.paperId,
      meta,
      (to, code, what) =>
        to.channel === "sms"
          ? sendSms({
              to: to.address,
              text: `${code} is your code to accept ${what}. It works for ${ACCEPT_CODE_MINUTES} minutes. Do not share it.`,
              templateVars: { otp: code },
            })
          : sendEmail({
              to: to.address,
              subject: `Your code to accept ${what}`,
              text: `Your one-time code is ${code}. It works for ${ACCEPT_CODE_MINUTES} minutes.\n\nIf you did not ask for it, you can ignore this email.`,
            }),
    );
    // The code itself never goes back to the browser.
    return r.sent
      ? { sent: true as const, channel: r.channel, hint: r.hint }
      : { sent: false as const, reason: r.reason };
  },
});

export const acceptPaperAction = defineAction({
  name: "buyerPortal.acceptPaper",
  auth: "public",
  input: z.object({
    token,
    paperId: z.uuid(),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Enter the 6-digit code."),
    agree: z.literal(true, { error: "Tick the box to accept." }),
  }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 20, windowSeconds: 900, by: "ip" },
  handler: ({ input, meta }) =>
    readBuyerCookie().then((s) => acceptPaper(input.token, s, input.paperId, input.code, meta)),
});

export const declinePaperAction = defineAction({
  name: "buyerPortal.declinePaper",
  auth: "public",
  input: z.object({ token, paperId: z.uuid(), reason: declineReason }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 10, windowSeconds: 900, by: "ip" },
  handler: ({ input, meta }) =>
    readBuyerCookie().then((s) => declinePaper(input.token, s, input.paperId, input.reason, meta)),
});
