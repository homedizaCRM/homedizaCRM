import "server-only";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  contacts,
  leads,
  messageTemplates,
  pipelineStages,
  pipelines,
  users,
  workflowRuns,
  workflows,
} from "@/server/db/schema";
import { leadVisible } from "@/server/domain/leads";
import { membersWith } from "@/server/domain/routing";
import { getWorkflow } from "@/server/domain/workflows";
import { defineQuery } from "@/server/ops/define";

/** Stages, templates and people the builder offers (this firm's only). */
async function builderOptions(tx: Tx) {
  const stages = await tx
    .select({
      id: pipelineStages.id,
      name: pipelineStages.name,
      pipelineName: pipelines.name,
    })
    .from(pipelineStages)
    .innerJoin(pipelines, eq(pipelines.id, pipelineStages.pipelineId))
    .orderBy(asc(pipelines.name), asc(pipelineStages.position));
  const templates = await tx
    .select({ id: messageTemplates.id, label: messageTemplates.label })
    .from(messageTemplates)
    .where(eq(messageTemplates.active, true))
    .orderBy(asc(messageTemplates.label));
  // M17: who a "hand the lead to" step may name: active members who work leads.
  const ids = await membersWith(tx, "lead.update");
  const members = ids.length
    ? await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, ids))
        .orderBy(asc(users.name))
    : [];
  return { stages, templates, members };
}

export const workflowList = defineQuery({
  name: "workflows.list",
  auth: "tenant",
  permission: "workflow.manage",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) => {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rows = await tx
      .select({
        id: workflows.id,
        name: workflows.name,
        enabled: workflows.enabled,
        trigger: workflows.trigger,
        conditions: workflows.conditions,
        steps: workflows.steps,
        stopWhenClosed: workflows.stopWhenClosed,
        updatedAt: workflows.updatedAt,
        waiting: sql<number>`(select count(*)::int from workflow_runs r where r.workflow_id = "workflows"."id" and r.status = 'waiting')`,
        finished30: sql<number>`(select count(*)::int from workflow_runs r where r.workflow_id = "workflows"."id" and r.status = 'done' and r.finished_at >= ${since.toISOString()})`,
      })
      .from(workflows)
      .orderBy(desc(workflows.enabled), asc(workflows.name));
    return { rows, ...(await builderOptions(tx)) };
  },
});
export type WorkflowList = Awaited<ReturnType<typeof workflowList.run>>;
export type WorkflowRow = WorkflowList["rows"][number];

export const workflowDetail = defineQuery({
  name: "workflows.get",
  auth: "tenant",
  permission: "workflow.manage",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.workflowId }),
  handler: async ({ tx, ctx, input }) => {
    const w = await getWorkflow(tx, input.id);
    // Run history: the lead's name only when the reader may see that lead.
    const runs = await tx
      .select({
        id: workflowRuns.id,
        status: workflowRuns.status,
        test: workflowRuns.test,
        stepIndex: workflowRuns.stepIndex,
        nextAt: workflowRuns.nextAt,
        log: workflowRuns.log,
        stopReason: workflowRuns.stopReason,
        createdAt: workflowRuns.createdAt,
        finishedAt: workflowRuns.finishedAt,
        leadId: sql<string | null>`case when ${leadVisible(ctx)} then ${leads.id} end`,
        leadName: sql<string | null>`case when ${leadVisible(ctx)} then ${contacts.name} end`,
      })
      .from(workflowRuns)
      .innerJoin(leads, eq(leads.id, workflowRuns.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(
        and(
          eq(workflowRuns.workflowId, w.id),
          gte(workflowRuns.createdAt, new Date(Date.now() - 90 * 86_400_000)),
        ),
      )
      .orderBy(desc(workflowRuns.createdAt))
      .limit(50);
    return {
      workflow: {
        id: w.id,
        name: w.name,
        enabled: w.enabled,
        trigger: w.trigger,
        conditions: w.conditions,
        steps: w.steps,
        stopWhenClosed: w.stopWhenClosed,
        updatedAt: w.updatedAt,
      },
      runs,
      ...(await builderOptions(tx)),
    };
  },
});
export type WorkflowDetail = Awaited<ReturnType<typeof workflowDetail.run>>;
