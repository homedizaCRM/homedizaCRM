"use server";
import {
  clearSkips,
  logFromQueue,
  queueLogInput,
  queueSettingsInput,
  queueSkipInput,
  saveQueueSettings,
  skipLead,
} from "@/server/domain/call-queue";
import { defineAction } from "@/server/ops/define";
import { z } from "zod";

export const queueLogAction = defineAction({
  name: "callQueue.log",
  auth: "tenant",
  permission: "lead.update",
  input: queueLogInput,
  probe: (b) => [
    { leadId: b.leadId, outcome: "no_answer" },
    { leadId: b.leadId, outcome: "call_back", callback: { preset: "tomorrow" } },
  ],
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => logFromQueue(tx, ctx, actor, input, new Date()),
});

export const queueSkipAction = defineAction({
  name: "callQueue.skip",
  auth: "tenant",
  permission: "lead.update",
  input: queueSkipInput,
  probe: (b) => ({ leadId: b.leadId, reason: "later" }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => skipLead(tx, ctx, actor, input, new Date()),
});

export const queueUnskipAction = defineAction({
  name: "callQueue.unskip",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({}),
  probe: null,
  probeExemptReason: "Deletes only the caller's own skips (user and tenant from the session).",
  handler: ({ tx, ctx, actor }) => clearSkips(tx, ctx, actor),
});

export const queueSettingsAction = defineAction({
  name: "callQueue.settings",
  auth: "tenant",
  permission: "settings.manage",
  input: queueSettingsInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own firm settings row (tenant from the session).",
  handler: ({ tx, ctx, input, actor }) => saveQueueSettings(tx, ctx, actor, input),
});
