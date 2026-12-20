import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { messageTemplates } from "@/server/db/schema";
import { bookingReminders, reminderSettingsOf } from "@/server/domain/payment-reminders";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** The reminders card on a booking. */
export const bookingRemindersQuery = defineQuery({
  name: "paymentReminders.forBooking",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ bookingId: z.uuid() }),
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await bookingReminders(tx, ctx, input.bookingId)),
    canManage: can(ctx, "booking.manage"),
  }),
});
export type BookingRemindersView = Awaited<ReturnType<typeof bookingRemindersQuery.run>>;

/** Settings → Buyer page: the reminder settings and the active WhatsApp templates to pick from. */
export const reminderSettingsQuery = defineQuery({
  name: "paymentReminders.settingsView",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({}),
  probe: null,
  probeExemptReason:
    "Reads only the caller's own firm settings and templates (tenant from the session).",
  handler: async ({ tx }) => ({
    settings: await reminderSettingsOf(tx),
    templates: await tx
      .select({
        id: messageTemplates.id,
        label: messageTemplates.label,
        variables: messageTemplates.variables,
      })
      .from(messageTemplates)
      .where(and(eq(messageTemplates.active, true)))
      .orderBy(asc(messageTemplates.label)),
  }),
});
export type ReminderSettingsView = Awaited<ReturnType<typeof reminderSettingsQuery.run>>;
