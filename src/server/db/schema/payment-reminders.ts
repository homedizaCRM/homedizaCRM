/**
 * M21 payment reminders sent to buyers. One row per instalment, kind and IST day, so the sweep can
 * run every few minutes without sending twice. Ids, dates and outcomes only: no personal data (the
 * message text, if any, is in `messages`, encrypted).
 */
import { boolean, date, index, pgEnum, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { REMINDER_KINDS } from "@/lib/payment-reminders";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";

export const reminderKind = pgEnum("payment_reminder_kind", REMINDER_KINDS);

export const paymentReminders = pgTable(
  "payment_reminders",
  {
    id: pk(),
    tenantId: tenantId(),
    bookingId: uuid().notNull(),
    paymentId: uuid().notNull(),
    kind: reminderKind().notNull(),
    /** The IST day it went out (the de-duplication key with payment and kind). */
    sentOn: date().notNull(),
    /** The due date it was about, as it stood then. */
    dueOn: date(),
    messageId: uuid(),
    emailed: boolean().notNull().default(false),
    /** Why nothing went out on a channel, e.g. no_consent; null when something was sent. */
    skipReason: text(),
    /** The staff member who pressed Send now; null for the automatic ones. */
    sentBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    index("payment_reminders_booking_idx").on(t.tenantId, t.bookingId),
    index("payment_reminders_payment_idx").on(t.tenantId, t.paymentId),
    tenantIsolation(),
  ],
);
