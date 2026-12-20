"use server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { pipelineStages } from "@/server/db/schema";
import { getVisibleLead } from "@/server/domain/leads";
import { defineAction } from "@/server/ops/define";
import { can } from "@/server/policy";
import { followupsFor } from "@/server/queries/followups";
import { timelineFor } from "@/server/queries/leads";

/** How many history entries the row panel shows; the lead page has the full list. */
const RECENT = 15;

/**
 * Quick-actions panel on the leads list: loaded when a user opens it on one row. Read-only, and
 * scoped like the lead page: a lead outside the caller's scope is not found.
 */
export const leadQuickPanel = defineAction({
  name: "leads.quickPanel",
  readOnly: true,
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: async ({ tx, ctx, input }) => {
    const l = await getVisibleLead(tx, ctx, input.leadId);
    const stages = await tx
      .select({
        id: pipelineStages.id,
        name: pipelineStages.name,
        category: pipelineStages.category,
      })
      .from(pipelineStages)
      .where(eq(pipelineStages.pipelineId, l.pipelineId))
      .orderBy(asc(pipelineStages.position));
    const { timeline, looseNotes } = await timelineFor(tx, ctx, l.id, RECENT);
    return {
      stageId: l.stageId,
      stages,
      followups: await followupsFor(tx, ctx, l.id),
      timeline,
      looseNotes: looseNotes.slice(0, 3),
      can: { update: can(ctx, "lead.update") },
    };
  },
});
export type LeadQuickPanel = Extract<
  Awaited<ReturnType<typeof leadQuickPanel>>,
  { ok: true }
>["data"];
