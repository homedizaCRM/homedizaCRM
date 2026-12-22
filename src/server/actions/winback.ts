"use server";
import { z } from "zod";
import {
  checkInInput,
  checkInLead,
  dropLead,
  reopenLead,
  setWinbackSettings,
  snoozeInput,
  snoozeLead,
  winbackSettingsInput,
} from "@/server/domain/winback";
import { scheduleMessage } from "@/server/jobs/messages";
import { defineAction } from "@/server/ops/define";

/** Reopen a lost lead: first open stage, owner kept when they can still work it, call-back tomorrow. */
export const reopenWinbackAction = defineAction({
  name: "winback.reopen",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => reopenLead(tx, ctx, actor, input.leadId),
});

/** A WhatsApp check-in from a template; the lead stays lost and is quiet for 30 days. */
export const checkInWinbackAction = defineAction({
  name: "winback.checkIn",
  auth: "tenant",
  permission: "lead.update",
  input: checkInInput,
  probe: (b) => ({ leadId: b.leadId, templateId: b.templateId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const r = await checkInLead(tx, ctx, actor, input);
    await scheduleMessage(ctx.tenantId, r.messageId);
    return r;
  },
});

export const snoozeWinbackAction = defineAction({
  name: "winback.snooze",
  auth: "tenant",
  permission: "lead.update",
  input: snoozeInput,
  probe: (b) => ({ leadId: b.leadId, days: 30 }),
  handler: ({ tx, ctx, input, actor }) => snoozeLead(tx, ctx, actor, input),
});

/** "No more tries" for this loss. */
export const dropWinbackAction = defineAction({
  name: "winback.drop",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: ({ tx, ctx, input, actor }) => dropLead(tx, ctx, actor, input.leadId),
});

export const winbackSettingsAction = defineAction({
  name: "winback.settings",
  auth: "tenant",
  permission: "settings.manage",
  input: winbackSettingsInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own firm settings (tenant from the session, RLS).",
  handler: ({ tx, ctx, input, actor }) => setWinbackSettings(tx, ctx.tenantId, actor, input),
});
