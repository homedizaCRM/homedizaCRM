/** M26 cost sheets and quotes. */
export const QUOTE_STATUSES = ["open", "booked", "withdrawn"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** Gujarat defaults: registration fee 1 % of the agreement value, waived for women buyers. */
export const DEFAULT_REGISTRATION_BPS = 100;
export const QUOTE_VALID_DAYS = [7, 15, 30] as const;
/** How long after a quote's validity its public page keeps working. */
export const QUOTE_LINK_GRACE_DAYS = 30;
/** Quotes that never became a booking are deleted this long after they expire. */
export const QUOTE_KEEP_MONTHS = 24;
export const MAX_EXTRAS = 6;
