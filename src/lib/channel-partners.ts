/**
 * M19 channel partner portal: constants shared by the server and the screens.
 *
 * A channel partner (an outside broker) registers a buyer. The registration protects the partner's
 * claim for a number of days the firm picks. A booking by that buyer inside the window creates a
 * payout to the partner at their agreed rate of the agreement value.
 */

/** How long a registration protects the partner's claim (days). */
export const PROTECTION_DAYS = [30, 60, 90, 180] as const;
export type ProtectionDays = (typeof PROTECTION_DAYS)[number];
export const DEFAULT_PROTECTION_DAYS: ProtectionDays = 90;

/** Default payout rate for a partner without one (basis points: 100 = 1 %). */
export const DEFAULT_PAYOUT_BPS = 100;
/** Highest payout rate a firm can set (5 %). */
export const MAX_PAYOUT_BPS = 500;

/** Days added by "Extend". */
export const EXTEND_DAYS = 30;

export const PAYOUT_STATUSES = ["due", "paid", "cancelled"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

/** Where a registered buyer stands, as the partner sees it. */
export const REGISTRATION_STATES = ["protected", "booked", "expired", "released", "lost"] as const;
export type RegistrationState = (typeof REGISTRATION_STATES)[number];

/** Payout for an agreement value at a rate in basis points, rounded down to the paisa. */
export const payoutFor = (agreementValuePaise: bigint, bps: number) =>
  (agreementValuePaise * BigInt(bps)) / 10_000n;

/** RERA agent registration numbers differ by state; keep them short and printable. */
export const RERA_AGENT_PATTERN = /^[A-Za-z0-9/._-]{4,40}$/;
