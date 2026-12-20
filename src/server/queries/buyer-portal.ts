import "server-only";
import { z } from "zod";
import { buyerCheckMethod, buyerLinkCard, openBuyerPortal } from "@/server/domain/buyer-portal";
import { env } from "@/server/env";
import { readBuyerCookie } from "@/server/http/buyer-cookie";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** The buyer page card on a booking: the live link to copy, and how it has been used. */
export const buyerLinkQuery = defineQuery({
  name: "buyerLinks.forBooking",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ bookingId: z.uuid() }),
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: async ({ tx, ctx, input }) => {
    const card = await buyerLinkCard(tx, ctx, input.bookingId, env().APP_URL);
    // Only people who can manage bookings may copy or switch off the link.
    return {
      ...card,
      canManage: can(ctx, "booking.manage"),
      link: can(ctx, "booking.manage") ? card.link : null,
    };
  },
});
export type BuyerLinkView = Awaited<ReturnType<typeof buyerLinkQuery.run>>;

/** Settings → Buyer page: how buyers prove who they are. */
export const buyerSettingsQuery = defineQuery({
  name: "buyerPortal.settingsView",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({}),
  probe: null,
  probeExemptReason: "Reads only the caller's own firm settings row (tenant from the session).",
  handler: async ({ tx }) => ({ check: await buyerCheckMethod(tx) }),
});

/** The public buyer page: the check, or (with a good session cookie) the booking. */
export const buyerPortalQuery = defineQuery({
  name: "buyerPortal.open",
  auth: "public",
  input: z.object({
    token: z.string().min(40).max(120),
    /** Tests pass the session; the page reads it from the HttpOnly cookie. */
    session: z.string().max(200).nullable().optional(),
  }),
  probe: null,
  probeExemptReason:
    "Public buyer page. The firm comes only from the server-verified token (blind-index lookup inside that firm under RLS); the booking shows only with a session made for that link. Covered by test/db/buyer-portal.test.ts.",
  rateLimit: { limit: 60, windowSeconds: 60, by: "ip" },
  handler: async ({ input }) =>
    openBuyerPortal(input.token, input.session ?? (await readBuyerCookie())),
});
export type BuyerPortalPage = Awaited<ReturnType<typeof buyerPortalQuery.run>>;
