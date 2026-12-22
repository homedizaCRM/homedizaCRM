/** M35 duplicate cleanup: shared constants (client and server). */

/** Why two leads look like the same buyer, strongest first. */
export const DUPLICATE_REASONS = ["same_contact", "phone", "email", "name"] as const;
export type DuplicateReason = (typeof DUPLICATE_REASONS)[number];

export const DUPLICATE_STATUSES = ["open", "merged", "dismissed", "gone"] as const;
export type DuplicateStatus = (typeof DUPLICATE_STATUSES)[number];

/** A name, phone or email shared by more leads than this is not a person (e.g. "Test", an office line). */
export const MAX_GROUP = 8;

const HONORIFICS = new Set([
  "mr",
  "mrs",
  "ms",
  "miss",
  "dr",
  "shri",
  "smt",
  "sri",
  "kumari",
  "prof",
]);

/**
 * A name's matching key: lower case, letters only, honorifics dropped, words in order. Two words
 * at least, so "Rahul" alone never matches another "Rahul".
 */
export function nameKey(name: string): string | null {
  const words = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !HONORIFICS.has(w));
  return words.length >= 2 ? words.join(" ") : null;
}
