import "server-only";
import { and, count, eq, inArray, lt, lte } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  contacts,
  leads,
  memberships,
  messageTemplates,
  pipelineStages,
  tasks,
  workflowRuns,
  workflows,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { PolicySubject } from "@/server/policy";
import { TASK_KINDS, TASK_PRIORITIES } from "@/lib/followup-options";
import { LEAD_SOURCES } from "@/lib/lead-options";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import {
  MAX_DELAY_MINUTES,
  MAX_STEPS,
  MAX_WORKFLOWS,
  NOTIFY_TARGETS,
  WORKFLOW_TRIGGERS,
  type StepOutcome,
  type WorkflowStep,
} from "@/lib/workflows";
import { hasWhatsappConsent, queueMessageForLead } from "./followups";
import { addActivity } from "./leads";
import { notify } from "./notifications";
import { membersWith } from "./routing";

type Subject = PolicySubject & { tenantId: string };

// ---- Rules ------------------------------------------------------------------------------------------

const delay = z.coerce.number().int().min(0).max(MAX_DELAY_MINUTES);
const stepInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("task"),
    delayMinutes: delay,
    title: freeText(200).pipe(z.string().min(1, "Say what needs doing.")),
    taskKind: z.enum(TASK_KINDS).default("follow_up"),
    priority: z.enum(TASK_PRIORITIES).default("normal"),
    dueInHours: z.coerce
      .number()
      .int()
      .min(0)
      .max(24 * 30),
  }),
  z.object({ kind: z.literal("whatsapp"), delayMinutes: delay, templateId: z.uuid() }),
  z.object({
    kind: z.literal("notify"),
    delayMinutes: delay,
    to: z.enum(NOTIFY_TARGETS),
    text: freeText(140).pipe(z.string().min(1, "Write the reminder.")),
  }),
]);

export const workflowInput = z.object({
  name: freeText(80).pipe(z.string().min(1, "Give the workflow a name.")),
  trigger: z.enum(WORKFLOW_TRIGGERS),
  stageId: z.uuid().nullable().optional(),
  sources: z.array(z.enum(LEAD_SOURCES)).max(LEAD_SOURCES.length).default([]),
  stopWhenClosed: z.boolean().default(true),
  steps: z.array(stepInput).min(1, "Add at least one step.").max(MAX_STEPS),
});
export const workflowUpdateInput = workflowInput.extend({ id: z.uuid() });

/** Check the ids a rule names belong to this firm, and keep only the conditions its trigger uses. */
async function shape(tx: Tx, input: z.output<typeof workflowInput>) {
  if (input.trigger === "stage_changed" && input.stageId) {
    const [st] = await tx
      .select({ id: pipelineStages.id })
      .from(pipelineStages)
      .where(eq(pipelineStages.id, input.stageId));
    if (!st) throw new ValidationError("Pick a stage.", { stageId: ["Pick a stage."] });
  }
  const templateIds = [
    ...new Set(input.steps.flatMap((s) => (s.kind === "whatsapp" ? [s.templateId] : []))),
  ];
  if (templateIds.length) {
    const found = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(and(inArray(messageTemplates.id, templateIds), eq(messageTemplates.active, true)));
    if (found.length !== templateIds.length)
      throw new ValidationError("Pick a WhatsApp template that is switched on.", {
        steps: ["Pick a WhatsApp template that is switched on."],
      });
  }
  return {
    name: input.name,
    trigger: input.trigger,
    conditions:
      input.trigger === "stage_changed"
        ? { stageId: input.stageId ?? null }
        : input.trigger === "lead_created"
          ? { sources: [...new Set(input.sources)] }
          : {},
    steps: input.steps as WorkflowStep[],
    stopWhenClosed: input.stopWhenClosed,
  };
}

/** What the audit log keeps: the rule's shape, no step wording beyond the firm's own names. */
const auditView = (w: {
  name: string;
  trigger: string;
  enabled?: boolean;
  steps: WorkflowStep[];
  stopWhenClosed: boolean;
}) => ({
  name: w.name,
  trigger: w.trigger,
  enabled: w.enabled ?? false,
  stopWhenClosed: w.stopWhenClosed,
  steps: w.steps.map((s) => `${s.kind}@${s.delayMinutes}m`).join(","),
});

export async function createWorkflow(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof workflowInput>,
) {
  const [n] = await tx.select({ n: count() }).from(workflows);
  if ((n?.n ?? 0) >= MAX_WORKFLOWS)
    throw new ValidationError(`A firm can keep up to ${MAX_WORKFLOWS} workflows.`);
  const v = await shape(tx, input);
  const id = uuidv7();
  // New rules start switched off, so nobody gets messages from a half-built rule.
  await tx
    .insert(workflows)
    .values({ id, tenantId: ctx.tenantId, createdBy: ctx.userId, enabled: false, ...v });
  await record(tx, actor, {
    action: "workflow.create",
    entityType: "workflow",
    entityId: id,
    after: auditView(v),
  });
  return { id };
}

export async function getWorkflow(tx: Tx, id: string) {
  const [w] = await tx.select().from(workflows).where(eq(workflows.id, id));
  if (!w) throw new NotFoundError();
  return w;
}

export async function updateWorkflow(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof workflowUpdateInput>,
) {
  const before = await getWorkflow(tx, input.id);
  const v = await shape(tx, input);
  await tx
    .update(workflows)
    .set({ ...v, updatedAt: new Date() })
    .where(eq(workflows.id, before.id));
  // Runs part-way through follow the new steps from their next step on; extra waiting runs past
  // the end simply finish.
  await record(tx, actor, {
    action: "workflow.update",
    entityType: "workflow",
    entityId: before.id,
    before: auditView(before),
    after: auditView({ ...v, enabled: before.enabled }),
  });
  return { id: before.id };
}

export async function setWorkflowEnabled(
  tx: Tx,
  actor: AuditActor,
  input: { id: string; enabled: boolean },
) {
  const w = await getWorkflow(tx, input.id);
  await tx
    .update(workflows)
    .set({ enabled: input.enabled, updatedAt: new Date() })
    .where(eq(workflows.id, w.id));
  // Switching off stops runs that are waiting; switching on never replays past events.
  if (!input.enabled)
    await stopRuns(tx, and(eq(workflowRuns.workflowId, w.id), eq(workflowRuns.status, "waiting")));
  await record(tx, actor, {
    action: input.enabled ? "workflow.enable" : "workflow.disable",
    entityType: "workflow",
    entityId: w.id,
    before: { enabled: w.enabled },
    after: { enabled: input.enabled },
  });
  return { id: w.id, enabled: input.enabled };
}

export async function deleteWorkflow(tx: Tx, actor: AuditActor, id: string) {
  const w = await getWorkflow(tx, id);
  // Runs go with the workflow (ON DELETE CASCADE).
  await tx.delete(workflows).where(eq(workflows.id, w.id));
  await record(tx, actor, {
    action: "workflow.delete",
    entityType: "workflow",
    entityId: w.id,
    before: auditView(w),
  });
  return { ok: true };
}

function stopRuns(tx: Tx, where: ReturnType<typeof and>, reason = "workflow_off") {
  return tx
    .update(workflowRuns)
    .set({ status: "cancelled", stopReason: reason, nextAt: null, finishedAt: new Date() })
    .where(where);
}

// ---- Runner -----------------------------------------------------------------------------------------

const systemActor = (tenantId: string): AuditActor => ({
  tenantId,
  userId: null,
  kind: "system",
  requestId: "workflow",
});

type Lead = typeof leads.$inferSelect;
type Rule = typeof workflows.$inferSelect;

async function activeMember(tx: Tx, userId: string | null) {
  if (!userId) return false;
  const [m] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active")))
    .limit(1);
  return !!m;
}

/** Who a step works for: the lead's owner, or whoever built the rule when the lead has none. */
async function workerFor(tx: Tx, lead: Lead, rule: Rule) {
  if (await activeMember(tx, lead.ownerId)) return lead.ownerId!;
  if (await activeMember(tx, rule.createdBy)) return rule.createdBy;
  return null;
}

async function runStep(
  tx: Tx,
  tenantId: string,
  rule: Rule,
  lead: Lead,
  step: WorkflowStep,
  sends: string[],
): Promise<Omit<StepOutcome, "step" | "at">> {
  const actor = systemActor(tenantId);
  if (step.kind === "task") {
    const assigneeId = await workerFor(tx, lead, rule);
    if (!assigneeId) return { outcome: "skipped", reason: "nobody" };
    const id = uuidv7();
    const dueAt = new Date(Date.now() + step.dueInHours * 3_600_000);
    await tx.insert(tasks).values({
      id,
      tenantId,
      leadId: lead.id,
      assigneeId,
      createdBy: rule.createdBy,
      kind: step.taskKind as (typeof TASK_KINDS)[number],
      priority: step.priority as (typeof TASK_PRIORITIES)[number],
      title: step.title,
      dueAt,
    });
    await addActivity(tx, tenantId, lead.id, null, "task_added", {
      taskId: id,
      title: step.title,
      dueAt: dueAt.toISOString(),
      assigneeId,
      workflowId: rule.id,
    });
    await notify(tx, tenantId, [assigneeId], "task_assigned", lead.id, { taskId: id });
    await record(tx, actor, {
      action: "task.create",
      entityType: "task",
      entityId: id,
      after: { leadId: lead.id, assigneeId, kind: step.taskKind, workflowId: rule.id },
    });
    return { outcome: "done" };
  }
  if (step.kind === "whatsapp") {
    const [c] = await tx
      .select({ id: contacts.id, phoneEnc: contacts.phoneEnc, anonymizedAt: contacts.anonymizedAt })
      .from(contacts)
      .where(eq(contacts.id, lead.contactId));
    if (!c?.phoneEnc || c.anonymizedAt) return { outcome: "skipped", reason: "no_phone" };
    if (!(await hasWhatsappConsent(tx, c.id))) return { outcome: "skipped", reason: "no_consent" };
    const [tpl] = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(and(eq(messageTemplates.id, step.templateId), eq(messageTemplates.active, true)));
    if (!tpl) return { outcome: "skipped", reason: "template_off" };
    const senderId = await workerFor(tx, lead, rule);
    if (!senderId) return { outcome: "skipped", reason: "nobody" };
    const { id } = await queueMessageForLead(
      tx,
      tenantId,
      actor,
      lead,
      senderId,
      { templateId: tpl.id, custom: [] },
      null,
      { automated: true },
    );
    sends.push(id);
    return { outcome: "done" };
  }
  const to =
    step.to === "lead_owner"
      ? (await activeMember(tx, lead.ownerId))
        ? [lead.ownerId!]
        : []
      : await membersWith(tx, "lead.reassign");
  if (!to.length) return { outcome: "skipped", reason: "nobody" };
  await notify(tx, tenantId, to, "workflow", lead.id, { workflowId: rule.id, detail: step.text });
  return { outcome: "done" };
}

/**
 * Run the steps that are due, for one firm. Claims runs with SKIP LOCKED so the worker and a lazy
 * request never run the same step twice. Each run works in a savepoint: one broken run is marked
 * failed and the others go on. Messages are handed to the sender after the transaction commits.
 */
export async function runDueWorkflows(tenantId: string, now = new Date(), limit = 100) {
  const result = await withTenant({ tenantId }, async (tx) => {
    const due = await tx
      .select()
      .from(workflowRuns)
      .where(and(eq(workflowRuns.status, "waiting"), lte(workflowRuns.nextAt, now)))
      .orderBy(workflowRuns.nextAt)
      .limit(limit)
      .for("update", { skipLocked: true });
    const sends: string[] = [];
    let steps = 0;
    let finished = 0;
    for (const run of due) {
      const finish = (status: "done" | "cancelled" | "failed", reason: string | null) =>
        tx
          .update(workflowRuns)
          .set({ status, stopReason: reason, nextAt: null, finishedAt: now })
          .where(eq(workflowRuns.id, run.id));
      const [rule] = await tx.select().from(workflows).where(eq(workflows.id, run.workflowId));
      if (!rule?.enabled) {
        await finish("cancelled", "workflow_off");
        continue;
      }
      const [lead] = await tx.select().from(leads).where(eq(leads.id, run.leadId));
      if (!lead || lead.deletedAt) {
        await finish("cancelled", "lead_gone");
        continue;
      }
      if (rule.stopWhenClosed && lead.closedAt && rule.trigger !== "booking_created") {
        await finish("cancelled", "lead_closed");
        continue;
      }
      try {
        const out = await tx.transaction(async (sp) => {
          const log = [...run.log];
          const mine: string[] = [];
          let i = run.stepIndex;
          let nextAt: Date | null = null;
          while (i < rule.steps.length) {
            const step = rule.steps[i]!;
            if (i > run.stepIndex && step.delayMinutes > 0) {
              nextAt = new Date(now.getTime() + step.delayMinutes * 60_000);
              break;
            }
            const r = await runStep(sp, tenantId, rule, lead, step, mine);
            log.push({ step: i, at: now.toISOString(), ...r });
            i++;
          }
          await sp
            .update(workflowRuns)
            .set(
              nextAt
                ? { stepIndex: i, nextAt, log }
                : { stepIndex: i, nextAt: null, log, status: "done", finishedAt: now },
            )
            .where(eq(workflowRuns.id, run.id));
          return { ran: i - run.stepIndex, done: !nextAt, mine };
        });
        steps += out.ran;
        if (out.done) finished++;
        sends.push(...out.mine);
      } catch (e) {
        console.error("[workflows] step failed", e instanceof Error ? e.name : "unknown");
        await finish("failed", "error");
        finished++;
      }
    }
    return { runs: due.length, steps, finished, sends };
  });
  if (result.sends.length) {
    const { scheduleMessage } = await import("@/server/jobs/messages");
    for (const id of result.sends) await scheduleMessage(tenantId, id);
  }
  return { runs: result.runs, steps: result.steps, finished: result.finished };
}

const lastRun = new Map<string, number>();
/** Lazy runner for hosts without a worker: at most once a minute per firm per server instance. */
export async function maybeRunWorkflows(tenantId: string) {
  const t = lastRun.get(tenantId) ?? 0;
  if (Date.now() - t < 60_000) return;
  lastRun.set(tenantId, Date.now());
  try {
    await runDueWorkflows(tenantId);
  } catch (e) {
    console.error("[workflows] run failed", e instanceof Error ? e.name : "unknown");
  }
}

/** Retention: finished runs are kept 90 days for the history, then removed. */
export function pruneWorkflowRuns(tx: Tx, before: Date) {
  return tx
    .delete(workflowRuns)
    .where(
      and(
        inArray(workflowRuns.status, ["done", "cancelled", "failed"]),
        lt(workflowRuns.finishedAt, before),
      ),
    )
    .returning({ id: workflowRuns.id });
}
