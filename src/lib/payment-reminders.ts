/**
 * M21 payment reminders: constants shared by the server and the screens.
 *
 * Before each instalment falls due (and, if the firm wants, while it is overdue) the buyer gets a
 * WhatsApp template and/or an email with the amount, the due date and a link to their buyer page.
 */
import { z } from "zod";
import {
  REMINDER_DAYS_BEFORE,
  OVERDUE_EVERY,
  MAX_OVERDUE_REMINDERS,
} from "./payment-reminder-options";

export * from "./payment-reminder-options";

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
