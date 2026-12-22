"use server";
import { z } from "zod";
import {
  markChatRead,
  replyInChat,
  replyInput,
  setChatDone,
  simulateIncoming,
  simulateInput,
} from "@/server/domain/wa-inbox";
import { scheduleMessage } from "@/server/jobs/messages";
import { defineAction } from "@/server/ops/define";

/** M29: a free reply in a chat, inside WhatsApp's 24-hour window. */
export const replyInChatAction = defineAction({
  name: "inbox.reply",
  auth: "tenant",
  permission: "lead.update",
  input: replyInput,
  rateLimit: { limit: 120, windowSeconds: 600 },
  probe: (b) => ({ leadId: b.leadId, text: "Hello" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const { id } = await replyInChat(tx, ctx, actor, input);
    await scheduleMessage(ctx.tenantId, id);
    return { id };
  },
});

export const markChatReadAction = defineAction({
  name: "inbox.read",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  rateLimit: { limit: 600, windowSeconds: 600 },
  probe: (b) => ({ leadId: b.leadId }),
  handler: ({ tx, ctx, input, actor }) => markChatRead(tx, ctx, actor, input.leadId),
});

export const setChatDoneAction = defineAction({
  name: "inbox.done",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ leadId: z.uuid(), done: z.boolean() }),
  probe: (b) => [
    { leadId: b.leadId, done: true },
    { leadId: b.leadId, done: false },
  ],
  handler: ({ tx, ctx, input, actor }) => setChatDone(tx, ctx, actor, input.leadId, input.done),
});

/** Demo and development only: pretend a buyer wrote. */
export const simulateIncomingAction = defineAction({
  name: "inbox.simulate",
  auth: "tenant",
  permission: "lead.update",
  input: simulateInput,
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ from: "lead" as const, leadId: b.leadId, text: "Is the flat available?" }),
  handler: ({ tx, ctx, input, actor }) => simulateIncoming(tx, ctx, actor, input),
});
