/** M38 referral rewards: shared by server and UI. */

/** What the firm gives a buyer whose friend books: money or a gift. */
export const REWARD_KINDS = ["cash", "gift"] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

export const REWARD_STATUSES = ["earned", "paid", "cancelled"] as const;
export type RewardStatus = (typeof REWARD_STATUSES)[number];

/** How a lead was tied to the buyer who referred it. */
export const REFERRAL_VIA = ["link", "staff"] as const;
export type ReferralVia = (typeof REFERRAL_VIA)[number];

/** ₹25,000 by default; the firm can change it (₹0 – ₹10 L). */
export const DEFAULT_REWARD_PAISE = 2_500_000n;
export const MAX_REWARD_PAISE = 100_000_000n;

/** Referral codes: 6 letters and digits without look-alikes (0/O, 1/I/L). */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 6;
export const CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;

/** "rb7k2q" or " RB7K2Q " → "RB7K2Q"; null when it cannot be a code. */
export function normaliseCode(v: string): string | null {
  const c = v.trim().toUpperCase().replace(/[\s-]/g, "");
  return CODE_PATTERN.test(c) ? c : null;
}

/** First name only, for the public page ("Rohan thinks you'll love…"). */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
