import "server-only";
import { z } from "zod";
import { callFirst, scoreOf, wentCold } from "@/server/domain/lead-scores";
import { getVisibleLead } from "@/server/domain/leads";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** A lead's score and the reasons for it (the lead must be visible). */
export const leadScoreQuery = defineQuery({
  name: "scores.forLead",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: async ({ tx, ctx, input }) => {
    const l = await getVisibleLead(tx, ctx, input.leadId);
    return { score: await scoreOf(tx, l.id) };
  },
});
export type LeadScoreData = Awaited<ReturnType<typeof leadScoreQuery.run>>;

/**
 * Today: the reader's own leads to call first, and for team leads and managers, the leads in their
 * scope that dropped out of Hot this week.
 */
export const todayScoresQuery = defineQuery({
  name: "scores.today",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const team = can(ctx, "lead.read.team") || can(ctx, "lead.read.all");
    return {
      callFirst: await callFirst(tx, ctx, team),
      wentCold: await wentCold(tx, ctx, new Date(), team ? 20 : 6),
      team,
    };
  },
});
export type TodayScoresData = Awaited<ReturnType<typeof todayScoresQuery.run>>;
