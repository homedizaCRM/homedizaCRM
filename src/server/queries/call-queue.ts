import "server-only";
import { z } from "zod";
import { callStats, myQueue } from "@/server/domain/call-queue";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";
import { hasCallPhone } from "./followups";
import { timelineFor } from "./leads";

/** M44: the caller's next lead, what is waiting, and their numbers today. */
export const callQueueQuery = defineQuery({
  name: "callQueue.mine",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const now = new Date();
    const q = await myQueue(tx, ctx, now);
    return {
      ...q,
      now,
      myPhone: await hasCallPhone(tx, ctx.userId),
      recent: q.lead ? (await timelineFor(tx, ctx, q.lead.id, 4)).timeline : [],
      can: { team: can(ctx, "report.read"), settings: can(ctx, "settings.manage") },
    };
  },
});
export type CallQueueData = Awaited<ReturnType<typeof callQueueQuery.run>>;

/** M44: today's calls per person the viewer may see (managers). */
export const callTeamQuery = defineQuery({
  name: "callQueue.team",
  auth: "tenant",
  permission: "report.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => ({ rows: await callStats(tx, ctx, new Date(), "team") }),
});
export type CallTeamData = Awaited<ReturnType<typeof callTeamQuery.run>>;
