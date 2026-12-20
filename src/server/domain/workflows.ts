import "server-only";
import { and, count, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  activities,
  bookingPayments,
  bookings,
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
  DUE_IN_DAYS,
  IDLE_DAYS,
  MAX_DELAY_MINUTES,
  MAX_STEPS,
  MAX_WORKFLOWS,
  NOTIFY_TARGETS,
  OVERDUE_HOURS,
  SWEEP_TRIGGERS,
  WORKFLOW_TRIGGERS,
  type StepOutcome,
  type WorkflowConditions,
  type WorkflowStep,
  type WorkflowTrigger,
} from "@/lib/workflows";
import { hasWhatsappConsent, queueMessageForLead } from "./followups";
import { addActivity, firstResponseDue, getVisibleLead } from "./leads";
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
  z.object({ kind: z.literal("assign"), delayMinutes: delay, userId: z.uuid() }),
  z.object({ kind: z.literal("stage"), delayMinutes: delay, stageId: z.uuid() }),
]);

export const workflowInput = z.object({
  name: freeText(80).pipe(z.string().min(1, "Give the workflow a name.")),
  trigger: z.enum(WORKFLOW_TRIGGERS),
  stageId: z.uuid().nullable().optional(),
  sources: z.array(z.enum(LEAD_SOURCES)).max(LEAD_SOURCES.length).default([]),
  idleDays: z.coerce.number().int().min(IDLE_DAYS.min).max(IDLE_DAYS.max).optional(),
  overdueHours: z.coerce.number().int().min(OVERDUE_HOURS.min).max(OVERDUE_HOURS.max).optional(),
  dueInDays: z.coerce.number().int().min(DUE_IN_DAYS.min).max(DUE_IN_DAYS.max).optional(),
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
  const stageIds = [
    ...new Set(input.steps.flatMap((s) => (s.kind === "stage" ? [s.stageId] : []))),
  ];
  if (stageIds.length) {
    const found = await tx
      .select({ id: pipelineStages.id })
      .from(pipelineStages)
      .where(inArray(pipelineStages.id, stageIds));
    if (found.length !== stageIds.length)
      throw new ValidationError("Pick a stage.", { steps: ["Pick a stage."] });
  }
  const userIds = [...new Set(input.steps.flatMap((s) => (s.kind === "assign" ? [s.userId] : [])))];
  if (userIds.length) {
    const ok = new Set(await membersWith(tx, "lead.update"));
    if (!userIds.every((u) => ok.has(u)))
      throw new ValidationError("Pick a team member who works leads.", {
        steps: ["Pick a team member who works leads."],
      });
  }
  return {
    name: input.name,
    trigger: input.trigger,
    conditions: conditionsFor(input),
    steps: input.steps as WorkflowStep[],
    stopWhenClosed: input.stopWhenClosed,
  };
}

function conditionsFor(input: z.output<typeof workflowInput>): WorkflowConditions {
  switch (input.trigger) {
    case "stage_changed":
      return { stageId: input.stageId ?? null };
    case "lead_created":
      return { sources: [...new Set(input.sources)] };
    case "lead_idle":
      return { idleDays: input.idleDays ?? IDLE_DAYS.default };
    case "task_overdue":
      return { overdueHours: input.overdueHours ?? OVERDUE_HOURS.default };
    case "payment_due":
      return { dueInDays: input.dueInDays ?? DUE_IN_DAYS.default };
    default:
      return {};
  }
}

/** What the audit log keeps: the rule's shape, no step wording beyond the firm's own names. */
const auditView = (w: {
  name: string;
  trigger: string;
  conditions: WorkflowConditions;
  enabled?: boolean;
  steps: WorkflowStep[];
  stopWhenClosed: boolean;
}) => ({
  name: w.name,
  trigger: w.trigger,
  conditions: w.conditions,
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
    .set({
      enabled: input.enabled,
      updatedAt: new Date(),
      // Sweep triggers react only to moments after this, so switching on never floods.
      ...(input.enabled && !w.enabled ? { enabledAt: new Date() } : {}),
    })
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
  if (step.kind === "assign") {
    // The member must still be in the firm and still work leads.
    if (!(await membersWith(tx, "lead.update")).includes(step.userId))
      return { outcome: "skipped", reason: "member_gone" };
    if (lead.ownerId === step.userId) return { outcome: "skipped", reason: "already" };
    const from = lead.ownerId;
    await tx
      .update(leads)
      .set({
        ownerId: step.userId,
        // Nobody has answered yet: the new owner gets a fresh first-response clock.
        ...(lead.firstRespondedAt
          ? {}
          : { firstResponseDueAt: await firstResponseDue(tx), slaBreachedAt: null }),
      })
      .where(eq(leads.id, lead.id));
    lead.ownerId = step.userId;
    await notify(tx, tenantId, [step.userId], "lead_assigned", lead.id, {
      by: "workflow",
      workflowId: rule.id,
    });
    // `automated` keeps workflow changes from starting other workflows (no loops).
    await addActivity(tx, tenantId, lead.id, null, "reassigned", {
      from,
      to: step.userId,
      workflowId: rule.id,
      automated: true,
    });
    await record(tx, actor, {
      action: "lead.reassign",
      entityType: "lead",
      entityId: lead.id,
      before: { ownerId: from },
      after: { ownerId: step.userId, workflowId: rule.id },
    });
    return { outcome: "done" };
  }
  if (step.kind === "stage") {
    const [st] = await tx.select().from(pipelineStages).where(eq(pipelineStages.id, step.stageId));
    if (!st || st.pipelineId !== lead.pipelineId)
      return { outcome: "skipped", reason: "other_pipeline" };
    if (st.id === lead.stageId) return { outcome: "skipped", reason: "already" };
    const [from] = await tx
      .select({ name: pipelineStages.name })
      .from(pipelineStages)
      .where(eq(pipelineStages.id, lead.stageId));
    const now = new Date();
    const closedAt = st.category === "open" ? null : (lead.closedAt ?? now);
    await tx
      .update(leads)
      .set({
        stageId: st.id,
        stageChangedAt: now,
        closedAt,
        lostReason: st.category === "lost" ? lead.lostReason : null,
      })
      .where(eq(leads.id, lead.id));
    const before = lead.stageId;
    lead.stageId = st.id;
    lead.closedAt = closedAt;
    await addActivity(tx, tenantId, lead.id, null, "stage_changed", {
      from: from?.name ?? null,
      to: st.name,
      workflowId: rule.id,
      automated: true,
    });
    await record(tx, actor, {
      action: "lead.stage_change",
      entityType: "lead",
      entityId: lead.id,
      before: { stageId: before },
      after: { stageId: st.id, workflowId: rule.id },
    });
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

type Run = typeof workflowRuns.$inferSelect;

/**
 * Why a sweep run should stop before its next step: the task got done, the instalment got paid,
 * or someone touched the quiet lead. Null to go on.
 */
async function subjectGone(tx: Tx, rule: Rule, run: Run): Promise<string | null> {
  if (!run.subjectId) return null;
  if (rule.trigger === "task_overdue") {
    const [t] = await tx
      .select({ doneAt: tasks.doneAt })
      .from(tasks)
      .where(eq(tasks.id, run.subjectId));
    return !t || t.doneAt ? "task_done" : null;
  }
  if (rule.trigger === "payment_due") {
    const [p] = await tx
      .select({
        amount: bookingPayments.amountPaise,
        received: bookingPayments.receivedPaise,
        cancelledAt: bookings.cancelledAt,
      })
      .from(bookingPayments)
      .innerJoin(bookings, eq(bookings.id, bookingPayments.bookingId))
      .where(eq(bookingPayments.id, run.subjectId));
    return !p || p.cancelledAt || p.received >= p.amount ? "paid" : null;
  }
  if (rule.trigger === "lead_idle") {
    // A person's touch or the buyer's message ends the quiet spell; the rule's own steps do not.
    const [a] = await tx
      .select({ id: activities.id })
      .from(activities)
      .where(
        and(
          eq(activities.leadId, run.leadId),
          gt(activities.createdAt, run.createdAt),
          or(isNotNull(activities.actorUserId), eq(activities.kind, "inbound")),
        ),
      )
      .limit(1);
    return a ? "lead_touched" : null;
  }
  return null;
}

/**
 * Run one claimed run as far as it can go now. A test run runs every step at once (waits are
 * skipped) and may use a rule that is off. Each run works in a savepoint: a broken run is marked
 * failed and the caller goes on. Message ids to hand to the sender go into `sends`.
 */
async function processRun(tx: Tx, tenantId: string, run: Run, now: Date, sends: string[]) {
  const finish = async (status: "done" | "cancelled" | "failed", reason: string | null) => {
    await tx
      .update(workflowRuns)
      .set({ status, stopReason: reason, nextAt: null, finishedAt: now })
      .where(eq(workflowRuns.id, run.id));
    return { ran: 0, finished: true };
  };
  const [rule] = await tx.select().from(workflows).where(eq(workflows.id, run.workflowId));
  if (!rule || (!rule.enabled && !run.test)) return finish("cancelled", "workflow_off");
  const [lead] = await tx.select().from(leads).where(eq(leads.id, run.leadId));
  if (!lead || lead.deletedAt) return finish("cancelled", "lead_gone");
  if (rule.stopWhenClosed && lead.closedAt && !CLOSED_OK.has(rule.trigger))
    return finish("cancelled", "lead_closed");
  const gone = await subjectGone(tx, rule, run);
  if (gone) return finish("cancelled", gone);
  try {
    const out = await tx.transaction(async (sp) => {
      const log = [...run.log];
      const mine: string[] = [];
      let i = run.stepIndex;
      let nextAt: Date | null = null;
      while (i < rule.steps.length) {
        const step = rule.steps[i]!;
        if (!run.test && i > run.stepIndex && step.delayMinutes > 0) {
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
      return { ran: i - run.stepIndex, finished: !nextAt, mine };
    });
    sends.push(...out.mine);
    return { ran: out.ran, finished: out.finished };
  } catch (e) {
    console.error("[workflows] step failed", e instanceof Error ? e.name : "unknown");
    return finish("failed", "error");
  }
}

/** Triggers whose runs go on after the lead is won or lost (the buyer has already booked). */
const CLOSED_OK = new Set<WorkflowTrigger>(["booking_created", "payment_due"]);

/** At most this many sweep runs start in one pass, so a busy firm is worked through over passes. */
const SWEEP_LIMIT = 200;

const DAY_MS = 86_400_000;
/** The calendar day in India for a moment, as YYYY-MM-DD. */
const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The leads (and what about them) a sweep rule should start for now. */
async function sweepCandidates(
  tx: Tx,
  rule: Rule,
  now: Date,
  limit: number,
): Promise<{ leadId: string; subjectId: string }[]> {
  const enabledAt = rule.enabledAt ?? rule.updatedAt;
  const c = rule.conditions;
  if (rule.trigger === "lead_idle") {
    const days = c.idleDays ?? IDLE_DAYS.default;
    // Quiet for `days` now, and the quiet spell crossed the line after the rule was switched on.
    return tx
      .select({ leadId: leads.id, subjectId: leads.id })
      .from(leads)
      .where(
        and(
          isNull(leads.closedAt),
          isNull(leads.deletedAt),
          isNull(leads.mergedIntoId),
          lte(leads.lastActivityAt, new Date(now.getTime() - days * DAY_MS)),
          gte(leads.lastActivityAt, new Date(enabledAt.getTime() - days * DAY_MS)),
          sql`NOT EXISTS (SELECT 1 FROM workflow_runs r WHERE r.workflow_id = ${rule.id}
            AND r.subject_id = "leads"."id" AND NOT r.test
            AND r.created_at >= "leads"."last_activity_at")`,
        ),
      )
      .orderBy(leads.lastActivityAt)
      .limit(limit);
  }
  if (rule.trigger === "task_overdue") {
    const ms = (c.overdueHours ?? OVERDUE_HOURS.default) * 3_600_000;
    return tx
      .select({ leadId: tasks.leadId, subjectId: tasks.id })
      .from(tasks)
      .innerJoin(leads, eq(leads.id, tasks.leadId))
      .where(
        and(
          isNull(tasks.doneAt),
          lte(tasks.dueAt, new Date(now.getTime() - ms)),
          gte(tasks.dueAt, new Date(enabledAt.getTime() - ms)),
          isNull(leads.deletedAt),
          rule.stopWhenClosed ? isNull(leads.closedAt) : undefined,
          sql`NOT EXISTS (SELECT 1 FROM workflow_runs r WHERE r.workflow_id = ${rule.id}
            AND r.subject_id = "tasks"."id" AND NOT r.test)`,
        ),
      )
      .orderBy(tasks.dueAt)
      .limit(limit);
  }
  if (rule.trigger === "payment_due") {
    const n = c.dueInDays ?? DUE_IN_DAYS.default;
    return tx
      .select({ leadId: bookings.leadId, subjectId: bookingPayments.id })
      .from(bookingPayments)
      .innerJoin(bookings, eq(bookings.id, bookingPayments.bookingId))
      .innerJoin(leads, eq(leads.id, bookings.leadId))
      .where(
        and(
          isNotNull(bookingPayments.dueOn),
          lt(bookingPayments.receivedPaise, bookingPayments.amountPaise),
          isNull(bookings.cancelledAt),
          isNull(leads.deletedAt),
          // "Due in n days" was reached today or earlier, but not before the rule was switched on.
          lte(bookingPayments.dueOn, addDays(istDay(now), n)),
          gte(bookingPayments.dueOn, addDays(istDay(enabledAt), n)),
          sql`NOT EXISTS (SELECT 1 FROM workflow_runs r WHERE r.workflow_id = ${rule.id}
            AND r.subject_id = "booking_payments"."id" AND NOT r.test)`,
        ),
      )
      .orderBy(bookingPayments.dueOn)
      .limit(limit);
  }
  return [];
}

/**
 * M17: start runs for the triggers nobody clicks (a lead gone quiet, a task overdue, an instalment
 * due). Only moments after the rule was switched on count, so switching a rule on never floods the
 * team or the buyers with old cases. Each task, instalment or quiet spell starts a rule once.
 */
export async function startSweepWorkflows(tx: Tx, tenantId: string, now = new Date()) {
  const rules = await tx
    .select()
    .from(workflows)
    .where(and(eq(workflows.enabled, true), inArray(workflows.trigger, [...SWEEP_TRIGGERS])));
  let started = 0;
  for (const rule of rules) {
    const first = rule.steps[0];
    if (!first || started >= SWEEP_LIMIT) continue;
    const found = await sweepCandidates(tx, rule, now, SWEEP_LIMIT - started);
    for (const f of found) {
      const made = await tx
        .insert(workflowRuns)
        .values({
          id: uuidv7(),
          tenantId,
          workflowId: rule.id,
          leadId: f.leadId,
          subjectId: f.subjectId,
          createdAt: now,
          nextAt: new Date(now.getTime() + first.delayMinutes * 60_000),
        })
        // A run already waiting for this lead: this one starts on a later pass.
        .onConflictDoNothing()
        .returning({ id: workflowRuns.id });
      started += made.length;
    }
  }
  return started;
}

async function scheduleSends(tenantId: string, sends: string[]) {
  if (!sends.length) return;
  const { scheduleMessage } = await import("@/server/jobs/messages");
  for (const id of sends) await scheduleMessage(tenantId, id);
}

/**
 * Run the steps that are due, for one firm, after starting any sweep runs. Claims runs with SKIP
 * LOCKED so the worker and a lazy request never run the same step twice. Messages are handed to
 * the sender after the transaction commits.
 */
export async function runDueWorkflows(tenantId: string, now = new Date(), limit = 100) {
  const result = await withTenant({ tenantId }, async (tx) => {
    const started = await startSweepWorkflows(tx, tenantId, now);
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
      const r = await processRun(tx, tenantId, run, now, sends);
      steps += r.ran;
      if (r.finished) finished++;
    }
    return { started, runs: due.length, steps, finished, sends };
  });
  await scheduleSends(tenantId, result.sends);
  return {
    started: result.started,
    runs: result.runs,
    steps: result.steps,
    finished: result.finished,
  };
}

/**
 * M17: try a rule on one lead now. Every step runs at once (waits are skipped) and the rule may
 * still be off; the steps are real (tasks, messages, changes), so the screen says so first. The
 * run is kept, marked as a test, so the history shows what happened.
 */
export async function testWorkflow(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: { id: string; leadId: string },
) {
  const rule = await getWorkflow(tx, input.id);
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  const now = new Date();
  const id = uuidv7();
  const [run] = await tx
    .insert(workflowRuns)
    .values({
      id,
      tenantId: ctx.tenantId,
      workflowId: rule.id,
      leadId: lead.id,
      test: true,
      nextAt: now,
    })
    .returning();
  const sends: string[] = [];
  await processRun(tx, ctx.tenantId, run!, now, sends);
  const [done] = await tx.select().from(workflowRuns).where(eq(workflowRuns.id, id));
  await record(tx, actor, {
    action: "workflow.test",
    entityType: "workflow",
    entityId: rule.id,
    after: { leadId: lead.id, runId: id, status: done?.status ?? null },
  });
  return {
    result: {
      runId: id,
      status: done?.status ?? "failed",
      stopReason: done?.stopReason ?? null,
      log: done?.log ?? [],
    },
    sends,
  };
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
