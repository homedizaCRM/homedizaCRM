"use server";
import {
  deliverReminders,
  pauseInput,
  reminderSettingsInput,
  saveReminderSettings,
  sendNowInput,
  sendReminderNow,
  setRemindersPaused,
} from "@/server/domain/payment-reminders";
import { defineAction } from "@/server/ops/define";

export const saveReminderSettingsAction = defineAction({
  name: "paymentReminders.settings",
  auth: "tenant",
  permission: "settings.manage",
  input: reminderSettingsInput,
  // The template id is checked inside the caller's firm (RLS); there is no other id to aim at.
  probe: (b) => ({ enabled: true, email: false, whatsappTemplateId: b.templateId }),
  handler: ({ tx, ctx, input, actor }) => saveReminderSettings(tx, ctx.tenantId, actor, input),
});

export const pauseRemindersAction = defineAction({
  name: "paymentReminders.pause",
  auth: "tenant",
  permission: "booking.manage",
  input: pauseInput,
  probe: (b) => [
    { bookingId: b.bookingId, paused: true },
    { bookingId: b.bookingId, paused: false },
  ],
  handler: ({ tx, ctx, input, actor }) => setRemindersPaused(tx, ctx, actor, input),
});

export const sendReminderNowAction = defineAction({
  name: "paymentReminders.sendNow",
  auth: "tenant",
  permission: "booking.manage",
  input: sendNowInput,
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ paymentId: b.bookingPaymentId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const r = await sendReminderNow(tx, ctx, actor, input);
    await deliverReminders(
      ctx.tenantId,
      r.messageId ? [r.messageId] : [],
      r.email ? [r.email] : [],
    );
    // The email address and text stay on the server.
    return { whatsapp: !!r.messageId, emailed: !!r.email, skipReason: r.skipReason };
  },
});
