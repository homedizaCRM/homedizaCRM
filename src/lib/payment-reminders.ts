/**
 * M21 payment reminders: constants shared by the server and the screens.
 *
 * Before each instalment falls due (and, if the firm wants, while it is overdue) the buyer gets a
 * WhatsApp template and/or an email with the amount, the due date and a link to their buyer page.
 */
import { z } from "zod";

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

export const reminderSettings = z.object({
  enabled: z.boolean().default(false),
  daysBefore: z
    .array(z.number().int())
    .max(REMINDER_DAYS_BEFORE.length)
    .transform((a) =>
      [...new Set(a)].filter((d) => (REMINDER_DAYS_BEFORE as readonly number[]).includes(d)),
    )
    .default([7, 1]),
  overdueEvery: z
    .number()
    .int()
    .refine((d) => (OVERDUE_EVERY as readonly number[]).includes(d), "Pick how often.")
    .default(7),
  overdueMax: z.number().int().min(1).max(MAX_OVERDUE_REMINDERS).default(3),
  email: z.boolean().default(true),
  whatsappTemplateId: z.uuid().nullable().default(null),
});
export type ReminderSettings = z.output<typeof reminderSettings>;
export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = reminderSettings.parse({});
