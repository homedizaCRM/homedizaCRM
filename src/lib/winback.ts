/** M36 win-back: shared constants (client and server). */

/** Why a lead was lost: a short list, so win-back can skip the ones not worth another try. */
export const LOST_REASONS = [
  "budget",
  "location",
  "not_ready",
  "loan",
  "unreachable",
  "bought_elsewhere",
  "not_interested",
  "other",
] as const;
export type LostReason = (typeof LOST_REASONS)[number];

/** By default these are not worth another try. Firms can change it in Settings. */
export const DEFAULT_WINBACK_SKIP: LostReason[] = ["bought_elsewhere", "not_interested"];

export const WINBACK_AFTER_DAYS = [30, 60, 90, 180] as const;
export const DEFAULT_WINBACK_DAYS = 90;
/** Lost leads older than this are history, not a second chance. */
export const WINBACK_MAX_AGE_DAYS = 730;
/** After a WhatsApp check-in, the lead waits this long before it shows again. */
export const CHECKIN_QUIET_DAYS = 30;
export const SNOOZE_DAYS = [30, 90, 180] as const;

export const WINBACK_DECISIONS = ["reopened", "checked_in", "snoozed", "dropped"] as const;
export type WinbackDecision = (typeof WINBACK_DECISIONS)[number];
