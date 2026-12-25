import "server-only";
import { z } from "zod";
import { withTenantRead } from "@/server/db/client";
import { callStats, myQueue, queueSide } from "@/server/domain/call-queue";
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
    // The queue in this transaction; the side figures at the same time in a read-only one.
    const [q, side] = await Promise.all([
      myQueue(tx, ctx, now),
      withTenantRead({ tenantId: ctx.tenantId, userId: ctx.userId }, async (t) => ({
        ...(await queueSide(t, ctx, now)),
        myPhone: await hasCallPhone(t, ctx.userId),
      })),
    ]);
    return {
      ...q,
      ...side,
      now,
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
