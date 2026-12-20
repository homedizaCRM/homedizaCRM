"use server";
import { z } from "zod";
import {
  buyerSettingsInput,
  createBuyerLink,
  revokeBuyerLink,
  saveBuyerSettings,
  sendBuyerCode,
  setSharedWithBuyer,
  shareWithBuyerInput,
  signOutBuyer,
  verifyBuyerCode,
  verifyBuyerDigits,
} from "@/server/domain/buyer-portal";
import { getVisibleLead } from "@/server/domain/leads";
import { env } from "@/server/env";
import { clearBuyerCookie, readBuyerCookie, setBuyerCookie } from "@/server/http/buyer-cookie";
import { sendEmail } from "@/server/notify";
import { defineAction } from "@/server/ops/define";
import { CODE_MINUTES } from "@/lib/buyer-portal";

// ---- Staff ---------------------------------------------------------------------------------------

export const createBuyerLinkAction = defineAction({
  name: "buyerLinks.create",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ bookingId: z.uuid() }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: ({ tx, ctx, input, actor }) =>
    createBuyerLink(tx, ctx, actor, input.bookingId, env().APP_URL),
});

export const revokeBuyerLinkAction = defineAction({
  name: "buyerLinks.revoke",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ bookingId: z.uuid() }),
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: ({ tx, ctx, input, actor }) => revokeBuyerLink(tx, ctx, actor, input.bookingId),
});

export const shareWithBuyerAction = defineAction({
  name: "attachments.shareWithBuyer",
  auth: "tenant",
  permission: "lead.update",
  input: shareWithBuyerInput,
  probe: (b) => [
    { attachmentId: b.attachmentId, shared: true },
    { attachmentId: b.attachmentId, shared: false },
  ],
  handler: ({ tx, ctx, input, actor }) =>
    setSharedWithBuyer(tx, actor, input, (leadId) => getVisibleLead(tx, ctx, leadId)),
});

export const saveBuyerSettingsAction = defineAction({
  name: "buyerPortal.settings",
  auth: "tenant",
  permission: "settings.manage",
  input: buyerSettingsInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own firm settings row (tenant from the session).",
  handler: ({ tx, ctx, input, actor }) => saveBuyerSettings(tx, ctx.tenantId, actor, input),
});

// ---- The buyer (public; the firm comes only from the server-verified token) ------------------------

const token = z.string().min(40).max(120);
const PUBLIC_REASON =
  "Public buyer page. The firm comes only from the server-verified token (blind-index lookup inside that firm under RLS); answers only for that link's booking. Covered by test/db/buyer-portal.test.ts.";

export const verifyBuyerDigitsAction = defineAction({
  name: "buyerPortal.verifyDigits",
  auth: "public",
  input: z.object({
    token,
    digits: z
      .string()
      .trim()
      .regex(/^\d{4}$/, "Enter 4 digits."),
  }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 20, windowSeconds: 900, by: "ip" },
  handler: async ({ input, meta }) => {
    const r = await verifyBuyerDigits(input.token, input.digits, meta);
    if (!r.ok) return { ok: false as const, reason: r.reason };
    await setBuyerCookie(r.session);
    return { ok: true as const };
  },
});

export const sendBuyerCodeAction = defineAction({
  name: "buyerPortal.sendCode",
  auth: "public",
  input: z.object({ token }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 6, windowSeconds: 900, by: "ip" },
  handler: async ({ input, meta }) => {
    const r = await sendBuyerCode(input.token, meta, (to, code, firmName) =>
      sendEmail({
        to,
        subject: `Your code for ${firmName || "your booking"}`,
        text: `Your one-time code is ${code}. It works for ${CODE_MINUTES} minutes.\n\nIf you did not ask for it, you can ignore this email.`,
      }),
    );
    // The code itself never goes back to the browser.
    return r.sent
      ? { sent: true as const, hint: r.hint }
      : { sent: false as const, reason: r.reason };
  },
});

export const verifyBuyerCodeAction = defineAction({
  name: "buyerPortal.verifyCode",
  auth: "public",
  input: z.object({
    token,
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Enter the 6-digit code."),
  }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 20, windowSeconds: 900, by: "ip" },
  handler: async ({ input, meta }) => {
    const r = await verifyBuyerCode(input.token, input.code, meta);
    if (!r.ok) return { ok: false as const, reason: r.reason };
    await setBuyerCookie(r.session);
    return { ok: true as const };
  },
});

export const signOutBuyerAction = defineAction({
  name: "buyerPortal.signOut",
  auth: "public",
  input: z.object({ token }),
  probe: null,
  probeExemptReason: PUBLIC_REASON,
  rateLimit: { limit: 30, windowSeconds: 600, by: "ip" },
  handler: async ({ input }) => {
    await signOutBuyer(input.token, await readBuyerCookie());
    await clearBuyerCookie();
    return { ok: true };
  },
});
