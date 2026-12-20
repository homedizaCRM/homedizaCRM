"use server";
import { z } from "zod";
import {
  createWorkflow,
  deleteWorkflow,
  setWorkflowEnabled,
  testWorkflow,
  updateWorkflow,
  workflowInput,
  workflowUpdateInput,
} from "@/server/domain/workflows";
import { scheduleMessage } from "@/server/jobs/messages";
import { defineAction } from "@/server/ops/define";

// ---- Workflow builder (M16) ------------------------------------------------------------------------

const probeSteps = [{ kind: "notify", delayMinutes: 60, to: "lead_owner", text: "Probe reminder" }];

export const createWorkflowAction = defineAction({
  name: "workflows.create",
  auth: "tenant",
  permission: "workflow.manage",
  input: workflowInput,
  rateLimit: { limit: 60, windowSeconds: 600 },
  probe: (b) => [
    { name: "Probe", trigger: "lead_created", steps: probeSteps },
    {
      name: "Probe stage",
      trigger: "stage_changed",
      stageId: b.stageId,
      steps: [{ kind: "whatsapp", delayMinutes: 0, templateId: b.templateId }],
    },
  ],
  handler: ({ tx, ctx, input, actor }) => createWorkflow(tx, ctx, actor, input),
});

export const updateWorkflowAction = defineAction({
  name: "workflows.update",
  auth: "tenant",
  permission: "workflow.manage",
  input: workflowUpdateInput,
  probe: (b) => ({ id: b.workflowId, name: "Probe", trigger: "visit_done", steps: probeSteps }),
  handler: ({ tx, input, actor }) => updateWorkflow(tx, actor, input),
});

export const setWorkflowEnabledAction = defineAction({
  name: "workflows.setEnabled",
  auth: "tenant",
  permission: "workflow.manage",
  input: z.object({ id: z.uuid(), enabled: z.boolean() }),
  probe: (b) => ({ id: b.workflowId, enabled: false }),
  handler: ({ tx, input, actor }) => setWorkflowEnabled(tx, actor, input),
});

export const deleteWorkflowAction = defineAction({
  name: "workflows.delete",
  auth: "tenant",
  permission: "workflow.manage",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.workflowId }),
  handler: ({ tx, input, actor }) => deleteWorkflow(tx, actor, input.id),
});

// ---- Workflow add-ons (M17) ------------------------------------------------------------------------

export const testWorkflowAction = defineAction({
  name: "workflows.test",
  auth: "tenant",
  permission: "workflow.manage",
  input: z.object({ id: z.uuid(), leadId: z.uuid() }),
  // Test runs do real work (tasks, messages), so they are kept few.
  rateLimit: { limit: 20, windowSeconds: 600 },
  probe: (b) => ({ id: b.workflowId, leadId: b.leadId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const { result, sends } = await testWorkflow(tx, ctx, actor, input);
    for (const id of sends) await scheduleMessage(ctx.tenantId, id);
    return result;
  },
});
