/**
 * M31 site visit day: shared constants and plain helpers (client and server).
 * An agent marks "on my way", checks in at the site (only the distance from the project's pin is
 * kept, never the phone's position), finishes with a short form, and the buyer can rate the visit
 * once from a link.
 */
export const VISIT_STAGES = ["on_the_way", "at_site"] as const;
export type VisitStage = (typeof VISIT_STAGES)[number];

/** What the buyer liked and what held them back, as quick chips. */
export const VISIT_LIKES = ["location", "price", "layout", "amenities", "view", "builder"] as const;
export type VisitLike = (typeof VISIT_LIKES)[number];
export const VISIT_CONCERNS = [
  "price",
  "location",
  "size",
  "possession",
  "loan",
  "family",
] as const;
export type VisitConcern = (typeof VISIT_CONCERNS)[number];

/** What happens next; each step but "not_interested" makes a follow-up task for the agent. */
export const VISIT_NEXT_STEPS = [
  "book",
  "second_visit",
  "family_visit",
  "think",
  "not_interested",
] as const;
export type VisitNextStep = (typeof VISIT_NEXT_STEPS)[number];
export const NEXT_STEP_TASK_DAYS: Record<Exclude<VisitNextStep, "not_interested">, number> = {
  book: 1,
  second_visit: 2,
  family_visit: 3,
  think: 2,
};

/** Within this distance of the project's pin counts as at the site. */
export const ONSITE_METERS = 500;
/** How long the buyer's rating link works after the visit. */
export const RATING_LINK_DAYS = 7;
export const BUYER_COMMENT_MAX = 500;

/** Great-circle distance in metres. */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** "120 m" or "2.3 km". */
export function formatDistance(m: number): string {
  return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}
