/** Plain lists and rules from payment-reminders.ts, free of zod so screens can import them cheaply. */

/** Days before the due date a reminder may go out. */
export const REMINDER_DAYS_BEFORE = [1, 3, 7, 15] as const;
/** Repeat while overdue: every this many days (0 = never). */
export const OVERDUE_EVERY = [0, 3, 7, 15] as const;
export const MAX_OVERDUE_REMINDERS = 5;

/** Reminders go out only in these IST hours, never at night. */
export const SEND_FROM_HOUR = 9;
export const SEND_UNTIL_HOUR = 20;

export const REMINDER_KINDS = ["before", "overdue", "manual"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const SKIP_REASONS = [
  "no_channel",
  "no_consent",
  "no_phone",
  "no_email",
  "template_off",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
