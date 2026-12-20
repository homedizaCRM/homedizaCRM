/**
 * M18 shared live inventory. A firm shares one project's live availability with a partner firm
 * through a secret link: `<tenantId>.<secret>`. The partner opens it as a public page, or adds it in
 * their own HomedizaCRM to see it under Inventory and ask for holds. Shared by server and screens.
 */

/** How long a link works, in days. */
export const SHARE_LINK_DAYS = [30, 90, 180, 365] as const;
export type ShareLinkDays = (typeof SHARE_LINK_DAYS)[number];

/** How long a partner may ask to hold a flat, in hours. */
export const PARTNER_HOLD_HOURS = [24, 48, 72] as const;

export const HOLD_REQUEST_STATUSES = ["pending", "approved", "declined"] as const;
export type HoldRequestStatus = (typeof HOLD_REQUEST_STATUSES)[number];

/**
 * What a partner sees of a flat's status: never who holds it or why. Booked and sold read the same;
 * blocked and rented flats are "not offered".
 */
export const PARTNER_STATUSES = ["available", "on_hold", "booked", "not_offered"] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

export function partnerStatus(s: string): PartnerStatus {
  if (s === "available") return "available";
  if (s === "hold") return "on_hold";
  if (s === "booked" || s === "sold") return "booked";
  return "not_offered";
}

/** A partner's view refreshes this often. */
export const LIVE_REFRESH_SECONDS = 30;

/** Limits: links per project, pending requests per link. */
export const MAX_LINKS_PER_PROJECT = 25;
export const MAX_PENDING_PER_LINK = 20;
export const MAX_PARTNER_LINKS = 100;

/** Pull the token out of a pasted link (".../live/<token>") or a bare token. */
export function tokenFromPaste(v: string): string | null {
  const s = v.trim();
  const m =
    /(?:\/live\/)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[\w-]{20,40})\/?(?:[?#].*)?$/i.exec(
      s,
    );
  return m ? m[1]! : null;
}
