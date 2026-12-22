"use server";
import { z } from "zod";
import { returnHandover, startHandover, startHandoverInput } from "@/server/domain/handover";
import { defineAction } from "@/server/ops/define";

/** Hand a member's open leads (with follow-ups and upcoming visits) to others. */
export const startHandoverAction = defineAction({
  name: "handover.start",
  auth: "tenant",
  permission: "lead.reassign",
  input: startHandoverInput,
  probe: (b) => ({
    fromUserId: b.agentUserId,
    kind: "leaving",
    split: "one",
    toUserIds: [b.agentUserId],
    byProject: {},
  }),
  rateLimit: { limit: 20, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => startHandover(tx, ctx, actor, input),
});

/** End leave cover early: the leads go back now. */
export const returnHandoverAction = defineAction({
  name: "handover.return",
  auth: "tenant",
  permission: "lead.reassign",
  input: z.object({ handoverId: z.uuid() }),
  probe: (b) => ({ handoverId: b.handoverId }),
  handler: ({ tx, ctx, input, actor }) =>
    returnHandover(tx, ctx.tenantId, actor, ctx.userId, input.handoverId),
});
