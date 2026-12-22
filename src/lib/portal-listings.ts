/**
 * M30 portal listing feed: shared constants and plain helpers (client and server).
 * A firm writes a portal listing (headline, description, photos) on a resale or rental flat and
 * publishes it; each feed is a secret link a property portal reads to pick up live listings.
 */
export const PORTAL_LISTING_STATUSES = ["draft", "live", "paused"] as const;
export type PortalListingStatus = (typeof PORTAL_LISTING_STATUSES)[number];

/** Which flats can go on portals: owners' resale and rental homes (not new project stock). */
export const FEED_KINDS = ["resale", "rental"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];

/** Portals a firm can name a feed for. The feed format is the same for all. */
export const PORTALS = ["99acres", "magicbricks", "housing", "nobroker", "other"] as const;
export type Portal = (typeof PORTALS)[number];

export const HEADLINE_MAX = 80;
export const DESCRIPTION_MAX = 2000;
export const MAX_LISTING_PHOTOS = 12;
export const MAX_FEEDS = 10;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** Unit statuses a live listing is actually sent for. Anything else drops out of the feed. */
export const FEEDABLE_UNIT_STATUSES = ["available"] as const;

export type FeedBlock = "draft" | "paused" | "unavailable" | "no_photos";

/** Why a live listing is not in the feeds right now, or null when it is. */
export function feedBlock(
  status: PortalListingStatus,
  unitStatus: string,
  photos: number,
): FeedBlock | null {
  if (status === "draft") return "draft";
  if (status === "paused") return "paused";
  if (!(FEEDABLE_UNIT_STATUSES as readonly string[]).includes(unitStatus)) return "unavailable";
  if (photos === 0) return "no_photos";
  return null;
}

/**
 * Text going to portals must not carry a phone number or email (portals show the firm's contact
 * and reject these). True when the text looks like it has one.
 */
export function hasContactDetails(text: string): boolean {
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) return true;
  const digits = text.replace(/[\s().-]/g, "");
  return /(?:\+?91)?[6-9]\d{9}/.test(digits);
}

/** The public listing code, e.g. "HZ-1004": portals show it, so it carries no flat number. */
export const listingRef = (n: number) => `HZ-${1000 + n}`;
