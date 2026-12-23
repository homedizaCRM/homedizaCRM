import "server-only";
import { env } from "@/server/env";
import { issueRatingLink, nextStepTask, ratingUrlForLead } from "./visit-rating";
import { VISIT_CONCERNS, VISIT_LIKES, VISIT_NEXT_STEPS } from "@/lib/visit-day";
import { and, asc, eq, gte, inArray, isNull, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import {
  blindIndex,
  decryptField,
  decryptOptional,
  encryptField,
  encryptOptional,
  type FieldRef,
} from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  calls,
  consents,
  contacts,
  leads,
  memberships,
  messageTemplates,
  messages,
  pipelineStages,
  projects,
  siteVisits,
  tasks,
  tenantSettings,
  tenants,
  users,
  waThreads,
} from "@/server/db/schema";
import { windowOpen } from "@/lib/whatsapp-inbox";
import { touchThreadOut } from "./wa-threads";
import {
  bridgeCall,
  CallError,
  pickDialer,
  type CallStatusUpdate,
} from "@/server/integrations/telephony";
import {
  pickSender,
  renderTemplate,
  sendTemplate,
  sendText,
  WaError,
  type WaStatusUpdate,
} from "@/server/integrations/whatsapp";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import { formatDate, formatTime } from "@/lib/format";
import {
  CALL_OUTCOMES,
  MESSAGE_RANK,
  OPEN_VISIT_STATUSES,
  TASK_KINDS,
  TASK_PRIORITIES,
  UNREACHED_OUTCOMES,
  VISIT_INTEREST,
  type CallOutcome,
  type MessageStatus,
  type TemplateVariable,
  failReason,
} from "@/lib/followup-options";
import { parseIstLocal } from "@/lib/ist";
import { maskPhone, normalizePhone } from "@/lib/phone";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import { addActivity, F, getVisibleLead, leadVisible } from "./leads";
import { notify } from "./notifications";
import { membersWith } from "./routing";

export const PICKUP_ADDRESS: FieldRef = { table: "site_visits", column: "pickup_address" };
export const MESSAGE_BODY: FieldRef = { table: "messages", column: "body" };
export const MESSAGE_PARAMS: FieldRef = { table: "messages", column: "params" };
export const MEMBER_PHONE: FieldRef = { table: "memberships", column: "phone" };
export const WA_TOKEN: FieldRef = { table: "tenant_settings", column: "wa_token" };
export const WA_APP_SECRET: FieldRef = { table: "tenant_settings", column: "wa_app_secret" };
export const WA_HOOK: FieldRef = { table: "tenant_settings", column: "wa_hook_token" };
export const TEL_API_KEY: FieldRef = { table: "tenant_settings", column: "tel_api_key" };
export const TEL_API_TOKEN: FieldRef = { table: "tenant_settings", column: "tel_api_token" };
export const TEL_HOOK: FieldRef = { table: "tenant_settings", column: "tel_hook_token" };

/** A datetime-local value ("2026-12-19T15:30"), read as IST. */
export const istDateTime = z.string().transform((v, c) => {
  const d = parseIstLocal(v);
  if (!d) {
    c.addIssue({ code: "custom", message: "Pick a date and time." });
    return z.NEVER;
  }
  return d;
});

// ---- Assignees --------------------------------------------------------------------------------------

/**
 * Who may be given a task or visit on a lead: yourself, the lead's owner, or, for people who can
 * reassign leads, anyone who can work leads. Decided here, never in the UI.
 */
async function assertAssignee(
  tx: Tx,
  ctx: PolicySubject,
  lead: { ownerId: string | null },
  userId: string,
  field: string,
) {
  if (userId === ctx.userId || userId === lead.ownerId) {
    const m = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.status, "active")))
      .limit(1);
    if (m.length) return;
  } else if (can(ctx, "lead.reassign") && (await membersWith(tx, "lead.update")).includes(userId)) {
    return;
  }
  throw new ValidationError("Pick yourself, the lead's owner or someone on the team.", {
    [field]: ["Pick someone who works this lead."],
  });
}

// ---- Tasks -----------------------------------------------------------------------------------------

export const taskFields = z.object({
  title: freeText(200).pipe(z.string().min(1, "Say what needs doing.")),
  kind: z.enum(TASK_KINDS).default("follow_up"),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  dueAt: istDateTime,
  assigneeId: z.uuid().optional(),
});

/** Tasks are visible through their lead (lead scope). */
export async function getVisibleTask(tx: Tx, ctx: PolicySubject, taskId: string) {
  const r = (
    await tx
      .select({ task: tasks, lead: leads })
      .from(tasks)
      .innerJoin(leads, eq(leads.id, tasks.leadId))
      .where(and(eq(tasks.id, taskId), leadVisible(ctx)))
      .limit(1)
  )[0];
  if (!r) throw new NotFoundError();
  return r;
}

const taskAudit = (t: typeof tasks.$inferSelect) => ({
  leadId: t.leadId,
  assigneeId: t.assigneeId,
  kind: t.kind,
  priority: t.priority,
  title: t.title,
  dueAt: t.dueAt.toISOString(),
  done: t.doneAt !== null,
});

export async function createTask(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  leadId: string,
  input: z.output<typeof taskFields>,
) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const assigneeId = input.assigneeId ?? lead.ownerId ?? ctx.userId;
  await assertAssignee(tx, ctx, lead, assigneeId, "assigneeId");
  const [t] = await tx
    .insert(tasks)
    .values({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      leadId,
      assigneeId,
      createdBy: ctx.userId,
      kind: input.kind,
      priority: input.priority,
      title: input.title,
      dueAt: input.dueAt,
    })
    .returning();
  await addActivity(tx, ctx.tenantId, leadId, ctx.userId, "task_added", {
    taskId: t!.id,
    title: t!.title,
    dueAt: t!.dueAt.toISOString(),
    assigneeId,
  });
  if (assigneeId !== ctx.userId)
    await notify(tx, ctx.tenantId, [assigneeId], "task_assigned", leadId, { taskId: t!.id });
  await record(tx, actor, {
    action: "task.create",
    entityType: "task",
    entityId: t!.id,
    after: taskAudit(t!),
  });
  return { id: t!.id };
}

export async function updateTask(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  taskId: string,
  input: z.output<typeof taskFields>,
) {
  const { task, lead } = await getVisibleTask(tx, ctx, taskId);
  const assigneeId = input.assigneeId ?? task.assigneeId;
  if (assigneeId !== task.assigneeId) await assertAssignee(tx, ctx, lead, assigneeId, "assigneeId");
  const [t] = await tx
    .update(tasks)
    .set({
      title: input.title,
      kind: input.kind,
      priority: input.priority,
      dueAt: input.dueAt,
      assigneeId,
    })
    .where(eq(tasks.id, taskId))
    .returning();
  if (assigneeId !== task.assigneeId && assigneeId !== ctx.userId)
    await notify(tx, ctx.tenantId, [assigneeId], "task_assigned", lead.id, { taskId });
  await record(tx, actor, {
    action: "task.update",
    entityType: "task",
    entityId: taskId,
    before: taskAudit(task),
    after: taskAudit(t!),
  });
}

export async function setTaskDone(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  taskId: string,
  done: boolean,
) {
  const { task } = await getVisibleTask(tx, ctx, taskId);
  if ((task.doneAt !== null) === done) return;
  const [t] = await tx
    .update(tasks)
    .set(done ? { doneAt: new Date(), doneBy: ctx.userId } : { doneAt: null, doneBy: null })
    .where(eq(tasks.id, taskId))
    .returning();
  if (done)
    await addActivity(tx, ctx.tenantId, task.leadId, ctx.userId, "task_done", {
      taskId,
      title: task.title,
    });
  await record(tx, actor, {
    action: done ? "task.complete" : "task.reopen",
    entityType: "task",
    entityId: taskId,
    before: taskAudit(task),
    after: taskAudit(t!),
  });
}

export async function deleteTask(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  taskId: string,
) {
  const { task } = await getVisibleTask(tx, ctx, taskId);
  await tx.delete(tasks).where(eq(tasks.id, taskId));
  await record(tx, actor, {
    action: "task.delete",
    entityType: "task",
    entityId: taskId,
    before: taskAudit(task),
  });
}

// ---- Site visits -------------------------------------------------------------------------------------

export const visitFields = z
  .object({
    scheduledAt: istDateTime,
    durationMinutes: z.coerce.number().int().min(15).max(480).default(60),
    projectId: z.uuid().nullable().default(null),
    agentId: z.uuid().optional(),
    pickup: z.boolean().default(false),
    pickupAddress: freeText(300).nullable().default(null),
    pickupAt: istDateTime.nullable().default(null),
    pickupNote: freeText(200).nullable().default(null),
  })
  .superRefine((v, c) => {
    if (v.pickup && v.pickupAt && v.pickupAt > v.scheduledAt)
      c.addIssue({
        code: "custom",
        path: ["pickupAt"],
        message: "Pickup must be before the visit.",
      });
  });

const noAddress = () =>
  new ValidationError("Add the pickup address.", { pickupAddress: ["Add the pickup address."] });

export async function getVisibleVisit(tx: Tx, ctx: PolicySubject, visitId: string) {
  const r = (
    await tx
      .select({ visit: siteVisits, lead: leads })
      .from(siteVisits)
      .innerJoin(leads, eq(leads.id, siteVisits.leadId))
      .where(and(eq(siteVisits.id, visitId), leadVisible(ctx)))
      .limit(1)
  )[0];
  if (!r) throw new NotFoundError();
  return r;
}

/** Audit view: never the pickup address, only whether there is one. */
const visitAudit = (v: typeof siteVisits.$inferSelect) => ({
  leadId: v.leadId,
  projectId: v.projectId,
  agentId: v.agentId,
  scheduledAt: v.scheduledAt.toISOString(),
  durationMinutes: v.durationMinutes,
  status: v.status,
  pickup: v.pickup,
  pickupAddress: v.pickupAddressEnc ? "[set]" : null,
  pickupAt: v.pickupAt?.toISOString() ?? null,
  interest: v.interest,
  rating: v.rating,
  liked: v.liked,
  concerns: v.concerns,
  nextStep: v.nextStep,
});

async function assertProject(tx: Tx, projectId: string | null) {
  if (!projectId) return;
  const p = await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
  if (!p.length) throw new ValidationError("Pick a project.", { projectId: ["Pick a project."] });
}

export async function scheduleVisit(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  leadId: string,
  input: z.output<typeof visitFields>,
) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const agentId = input.agentId ?? lead.ownerId ?? ctx.userId;
  await assertAssignee(tx, ctx, lead, agentId, "agentId");
  await assertProject(tx, input.projectId);
  if (input.pickup && !input.pickupAddress) throw noAddress();
  const id = uuidv7();
  const [v] = await tx
    .insert(siteVisits)
    .values({
      id,
      tenantId: ctx.tenantId,
      leadId,
      projectId: input.projectId,
      agentId,
      createdBy: ctx.userId,
      scheduledAt: input.scheduledAt,
      durationMinutes: input.durationMinutes,
      pickup: input.pickup,
      pickupAddressEnc:
        input.pickup && input.pickupAddress
          ? await encryptField(tx, ctx.tenantId, PICKUP_ADDRESS, input.pickupAddress)
          : null,
      pickupAt: input.pickup ? input.pickupAt : null,
      pickupNote: input.pickup ? input.pickupNote : null,
    })
    .returning();
  await addActivity(tx, ctx.tenantId, leadId, ctx.userId, "visit_scheduled", {
    visitId: id,
    at: input.scheduledAt.toISOString(),
    projectId: input.projectId,
    pickup: input.pickup,
  });
  if (agentId !== ctx.userId)
    await notify(tx, ctx.tenantId, [agentId], "visit_assigned", leadId, { visitId: id });
  await record(tx, actor, {
    action: "visit.create",
    entityType: "site_visit",
    entityId: id,
    after: visitAudit(v!),
  });
  return { id };
}

export async function rescheduleVisit(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  visitId: string,
  input: z.output<typeof visitFields>,
) {
  const { visit, lead } = await getVisibleVisit(tx, ctx, visitId);
  if (!OPEN_VISIT_STATUSES.includes(visit.status))
    throw new ValidationError("This visit is closed. Schedule a new one.");
  const agentId = input.agentId ?? visit.agentId;
  if (agentId !== visit.agentId) await assertAssignee(tx, ctx, lead, agentId, "agentId");
  await assertProject(tx, input.projectId);
  if (input.pickup && !input.pickupAddress && !visit.pickupAddressEnc) throw noAddress();
  const [v] = await tx
    .update(siteVisits)
    .set({
      scheduledAt: input.scheduledAt,
      durationMinutes: input.durationMinutes,
      projectId: input.projectId,
      agentId,
      // A changed time needs the buyer to confirm again.
      status:
        input.scheduledAt.getTime() === visit.scheduledAt.getTime() ? visit.status : "scheduled",
      pickup: input.pickup,
      // Left empty on a reschedule, the stored address stays.
      pickupAddressEnc: !input.pickup
        ? null
        : input.pickupAddress
          ? await encryptField(tx, ctx.tenantId, PICKUP_ADDRESS, input.pickupAddress)
          : visit.pickupAddressEnc,
      pickupAt: input.pickup ? input.pickupAt : null,
      pickupNote: input.pickup ? input.pickupNote : null,
    })
    .where(eq(siteVisits.id, visitId))
    .returning();
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "visit_updated", {
    visitId,
    status: v!.status,
    at: v!.scheduledAt.toISOString(),
    change: "rescheduled",
  });
  if (agentId !== visit.agentId && agentId !== ctx.userId)
    await notify(tx, ctx.tenantId, [agentId], "visit_assigned", lead.id, { visitId });
  await record(tx, actor, {
    action: "visit.update",
    entityType: "site_visit",
    entityId: visitId,
    before: visitAudit(visit),
    after: visitAudit(v!),
  });
}

export const visitOutcome = z.discriminatedUnion("status", [
  z.object({ status: z.literal("confirmed") }),
  z.object({
    status: z.literal("done"),
    interest: z.enum(VISIT_INTEREST),
    rating: z.coerce.number().int().min(1).max(5).nullable().default(null),
    feedback: freeText(1000).nullable().default(null),
    /** M31: quick chips and what happens next (which makes the follow-up task). */
    liked: z
      .array(z.enum(VISIT_LIKES))
      .max(VISIT_LIKES.length)
      .default([])
      .transform((v) => [...new Set(v)]),
    concerns: z
      .array(z.enum(VISIT_CONCERNS))
      .max(VISIT_CONCERNS.length)
      .default([])
      .transform((v) => [...new Set(v)]),
    nextStep: z.enum(VISIT_NEXT_STEPS).nullable().default(null),
  }),
  z.object({ status: z.literal("no_show"), feedback: freeText(500).nullable().default(null) }),
  z.object({ status: z.literal("cancelled"), reason: freeText(300).nullable().default(null) }),
]);

export async function setVisitStatus(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  visitId: string,
  input: z.output<typeof visitOutcome>,
) {
  const { visit, lead } = await getVisibleVisit(tx, ctx, visitId);
  if (!OPEN_VISIT_STATUSES.includes(visit.status))
    throw new ValidationError("This visit is already closed.");
  // M31: a visit the agent has checked in at may finish before its booked time.
  const early = visit.scheduledAt > new Date();
  if (
    (input.status === "no_show" && early) ||
    (input.status === "done" && early && visit.stage !== "at_site")
  )
    throw new ValidationError("This visit hasn't happened yet.");
  const [v] = await tx
    .update(siteVisits)
    .set({
      status: input.status,
      // M31: the live stage ends with the visit.
      ...(input.status === "confirmed" ? {} : { stage: null }),
      ...(input.status === "done"
        ? {
            interest: input.interest,
            rating: input.rating,
            feedback: input.feedback,
            liked: input.liked,
            concerns: input.concerns,
            nextStep: input.nextStep,
            completedAt: new Date(),
          }
        : input.status === "no_show"
          ? { feedback: input.feedback, completedAt: new Date() }
          : input.status === "cancelled"
            ? { cancelReason: input.reason }
            : {}),
    })
    .where(eq(siteVisits.id, visitId))
    .returning();
  if (input.status === "done") {
    await issueRatingLink(tx, ctx.tenantId, visitId);
    await nextStepTask(tx, ctx.tenantId, visit, input.nextStep, ctx.userId);
  }
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "visit_updated", {
    visitId,
    status: input.status,
    at: visit.scheduledAt.toISOString(),
    ...(input.status === "done"
      ? { interest: input.interest, rating: input.rating, nextStep: input.nextStep }
      : {}),
  });
  await record(tx, actor, {
    action: `visit.${input.status === "confirmed" ? "confirm" : input.status === "done" ? "complete" : input.status === "no_show" ? "no_show" : "cancel"}`,
    entityType: "site_visit",
    entityId: visitId,
    before: visitAudit(visit),
    after: visitAudit(v!),
  });
}

// ---- WhatsApp ---------------------------------------------------------------------------------------

export async function hasWhatsappConsent(tx: Tx, contactId: string) {
  const c = await tx
    .select({ id: consents.id })
    .from(consents)
    .where(
      and(
        eq(consents.contactId, contactId),
        eq(consents.purpose, "whatsapp"),
        isNull(consents.withdrawnAt),
      ),
    )
    .limit(1);
  return c.length > 0;
}

type FillContext = {
  leadName: string;
  agentName: string;
  firmName: string;
  projectName: string | null;
  visitAt: Date | null;
  /** Set only when the server sends a share link it has just created. */
  shareUrl?: string | null;
  /** M21: set only for a payment reminder. */
  payment?: { label: string; amount: string; dueDate: string } | null;
  buyerUrl?: string | null;
  /** M26: set only when a quote is sent. */
  quoteUrl?: string | null;
  /** M31: the buyer's rating link for their last finished visit. */
  ratingUrl?: string | null;
  /** M37: the news line of a price alert. */
  priceNews?: string | null;
};

/** Resolve template variables on the server; the browser only sends a template id and custom text. */
export function fillVariables(
  vars: TemplateVariable[],
  f: FillContext,
  custom: string[],
): string[] {
  let k = 0;
  return vars.map((v) => {
    const value =
      v.field === "lead.first_name"
        ? f.leadName.split(/\s+/)[0]
        : v.field === "lead.name"
          ? f.leadName
          : v.field === "agent.name"
            ? f.agentName
            : v.field === "firm.name"
              ? f.firmName
              : v.field === "project.name"
                ? f.projectName
                : v.field === "visit.date"
                  ? f.visitAt && formatDate(f.visitAt)
                  : v.field === "visit.time"
                    ? f.visitAt && formatTime(f.visitAt)
                    : v.field === "share.link"
                      ? (f.shareUrl ?? null)
                      : v.field === "payment.label"
                        ? (f.payment?.label ?? null)
                        : v.field === "payment.amount"
                          ? (f.payment?.amount ?? null)
                          : v.field === "payment.due_date"
                            ? (f.payment?.dueDate ?? null)
                            : v.field === "buyer.link"
                              ? (f.buyerUrl ?? null)
                              : v.field === "quote.link"
                                ? (f.quoteUrl ?? null)
                                : v.field === "visit.rating_link"
                                  ? (f.ratingUrl ?? null)
                                  : (custom[k++] ?? null);
    return (value || v.fallback || "").slice(0, 200);
  });
}

export const sendMessageInput = z.object({
  leadId: z.uuid(),
  templateId: z.uuid(),
  visitId: z.uuid().nullable().default(null),
  custom: z.array(freeText(200)).max(5).default([]),
});

/**
 * Queue a template message for a lead. Requires WhatsApp consent (DPDP). The rendered text is
 * stored encrypted; the phone number is read from the contact only when the job sends it.
 */
export async function queueMessage(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  input: z.output<typeof sendMessageInput>,
  extra: { shareUrl?: string } = {},
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  let visit: typeof siteVisits.$inferSelect | null = null;
  if (input.visitId) {
    visit = (await getVisibleVisit(tx, ctx, input.visitId)).visit;
    if (visit.leadId !== lead.id) throw new NotFoundError();
  }
  return queueMessageForLead(tx, ctx.tenantId, actor, lead, ctx.userId, input, visit, extra);
}

/**
 * The send itself, for a lead already checked by the caller: a user's scope (queueMessage) or a
 * firm workflow (M16, sender = the lead's owner). Consent and number checks always apply here.
 */
export async function queueMessageForLead(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  lead: typeof leads.$inferSelect,
  senderId: string,
  input: Pick<z.output<typeof sendMessageInput>, "templateId" | "custom">,
  visit: typeof siteVisits.$inferSelect | null = null,
  /** automated: sent by a workflow; it does not count as the owner's first response. */
  extra: {
    shareUrl?: string;
    automated?: boolean;
    payment?: FillContext["payment"];
    buyerUrl?: string | null;
    quoteUrl?: string | null;
    /** M24: the campaign it belongs to (a broadcast: the lead's last activity is not touched). */
    campaign?: { id: string; name: string };
    /** M37: a price alert (also a broadcast): its project fills {project} and its news line. */
    priceAlert?: { id: string; projectId: string; headline: string };
  } = {},
) {
  const contact = (await tx.select().from(contacts).where(eq(contacts.id, lead.contactId)))[0]!;
  if (!contact.phoneEnc || contact.anonymizedAt)
    throw new ValidationError("This lead has no mobile number.");
  if (!(await hasWhatsappConsent(tx, contact.id)))
    throw new ValidationError(
      "This buyer hasn't agreed to WhatsApp messages. Record their consent first.",
    );
  const tpl = (
    await tx
      .select()
      .from(messageTemplates)
      .where(and(eq(messageTemplates.id, input.templateId), eq(messageTemplates.active, true)))
  )[0];
  if (!tpl) throw new ValidationError("Pick a template.", { templateId: ["Pick a template."] });
  const projectId = visit?.projectId ?? extra.priceAlert?.projectId ?? null;
  const broadcast = !!extra.campaign || !!extra.priceAlert;
  const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
  const agentId = visit?.agentId ?? lead.ownerId ?? senderId;
  const [agent] = await tx.select({ name: users.name }).from(users).where(eq(users.id, agentId));
  const project = projectId
    ? (await tx.select({ name: projects.name }).from(projects).where(eq(projects.id, projectId)))[0]
    : undefined;
  const params = fillVariables(
    tpl.variables,
    {
      leadName: contact.name,
      agentName: agent?.name ?? "",
      firmName: firm?.name ?? "",
      projectName: project?.name ?? null,
      visitAt: visit?.scheduledAt ?? null,
      shareUrl: extra.shareUrl ?? null,
      payment: extra.payment ?? null,
      buyerUrl: extra.buyerUrl ?? null,
      quoteUrl: extra.quoteUrl ?? null,
      ratingUrl: tpl.variables.some((x) => x.field === "visit.rating_link")
        ? await ratingUrlForLead(tx, tenantId, lead.id, env().APP_URL)
        : null,
      priceNews: extra.priceAlert?.headline ?? null,
    },
    input.custom,
  );
  const id = uuidv7();
  const rendered = renderTemplate(tpl.body, params);
  await tx.insert(messages).values({
    id,
    tenantId,
    leadId: lead.id,
    templateId: tpl.id,
    templateName: tpl.name,
    bodyEnc: await encryptField(tx, tenantId, MESSAGE_BODY, rendered),
    paramsEnc: await encryptField(tx, tenantId, MESSAGE_PARAMS, JSON.stringify(params)),
    sentBy: senderId,
    visitId: visit?.id ?? null,
  });
  // M29: a template in a chat the buyer started shows in the inbox (a campaign stays out of it).
  if (!broadcast)
    await touchThreadOut(tx, tenantId, lead.id, rendered, { markRead: !extra.automated });
  await addActivity(
    tx,
    tenantId,
    lead.id,
    senderId,
    "whatsapp",
    {
      messageId: id,
      template: tpl.label,
      ...(extra.automated ? { automated: true } : {}),
      ...(extra.campaign ? { campaign: extra.campaign.name } : {}),
      ...(extra.priceAlert ? { priceAlert: extra.priceAlert.headline } : {}),
    },
    !extra.automated && !extra.priceAlert,
    !broadcast,
  );
  await record(tx, actor, {
    action: "message.send",
    entityType: "message",
    entityId: id,
    after: {
      leadId: lead.id,
      template: tpl.name,
      language: tpl.language,
      visitId: visit?.id ?? null,
      ...(extra.campaign ? { campaignId: extra.campaign.id } : {}),
      ...(extra.priceAlert ? { priceAlertId: extra.priceAlert.id } : {}),
    },
  });
  return { id };
}

async function waSender(tx: Tx, tenantId: string) {
  const s = (await tx.select().from(tenantSettings).limit(1))[0];
  if (s?.waPhoneNumberId && s.waTokenEnc)
    return pickSender({
      phoneNumberId: s.waPhoneNumberId,
      token: await decryptField(tx, tenantId, WA_TOKEN, s.waTokenEnc),
    });
  return pickSender(null);
}

const MAX_SEND_ATTEMPTS = 3;

/**
 * Send one queued message (worker job or inline after the request). Claims the row first so two
 * runners never send twice. Retryable provider errors put it back in the queue, up to 3 tries.
 */
export async function processMessage(tenantId: string, messageId: string) {
  const claimed = await withTenant({ tenantId }, async (tx) => {
    const [m] = await tx
      .update(messages)
      .set({ status: "sending", attempts: sql`${messages.attempts} + 1` })
      .where(and(eq(messages.id, messageId), eq(messages.status, "queued")))
      .returning();
    if (!m) return null;
    const lead = (await tx.select().from(leads).where(eq(leads.id, m.leadId)))[0];
    const contact = lead
      ? (await tx.select().from(contacts).where(eq(contacts.id, lead.contactId)))[0]
      : undefined;
    const tpl = m.templateId
      ? (await tx.select().from(messageTemplates).where(eq(messageTemplates.id, m.templateId)))[0]
      : undefined;
    return {
      m,
      to: await decryptOptional(tx, tenantId, F.phone, contact?.phoneEnc ?? null),
      params: m.paramsEnc
        ? (JSON.parse(await decryptField(tx, tenantId, MESSAGE_PARAMS, m.paramsEnc)) as string[])
        : [],
      // M29: a free reply sends its own text (the 24-hour window was checked when it was queued).
      text:
        m.kind === "text" && m.bodyEnc
          ? await decryptField(tx, tenantId, MESSAGE_BODY, m.bodyEnc)
          : null,
      language: tpl?.language ?? "en",
      sender: await waSender(tx, tenantId),
    };
  });
  if (!claimed) return { status: "skipped" as const };
  const { m, to, params, language, sender, text } = claimed;
  let outcome:
    { ok: true; providerMessageId: string } | { ok: false; error: string; retry: boolean };
  if (!to) outcome = { ok: false, error: "no_phone", retry: false };
  else if (m.direction !== "out" || m.kind === "media")
    outcome = { ok: false, error: "not_sendable", retry: false };
  else {
    try {
      outcome = {
        ok: true,
        providerMessageId:
          m.kind === "text"
            ? await sendText(sender, { to, body: text ?? "" })
            : await sendTemplate(sender, {
                to,
                template: m.templateName ?? "",
                language,
                params,
              }),
      };
    } catch (e) {
      outcome =
        e instanceof WaError
          ? { ok: false, error: e.code, retry: e.retryable }
          : { ok: false, error: "network", retry: true };
    }
  }
  return withTenant({ tenantId }, async (tx) => {
    if (outcome.ok) {
      await tx
        .update(messages)
        .set({
          status: "sent",
          providerMessageId: outcome.providerMessageId,
          sentAt: new Date(),
          error: null,
        })
        .where(eq(messages.id, m.id));
      return { status: "sent" as const, providerMessageId: outcome.providerMessageId };
    }
    const retry = outcome.retry && m.attempts < MAX_SEND_ATTEMPTS;
    await tx
      .update(messages)
      .set(
        retry
          ? { status: "queued", error: outcome.error }
          : { status: "failed", error: outcome.error, failedAt: new Date() },
      )
      .where(eq(messages.id, m.id));
    if (!retry) await notifyFailed(tx, tenantId, m.id);
    return { status: retry ? ("queued" as const) : ("failed" as const) };
  });
}

/**
 * M14: a message has failed for good. Tell the person who sent it and the lead's owner, with the
 * reason in words (the bell shows the lead's name only under the reader's own scope).
 */
async function notifyFailed(tx: Tx, tenantId: string, messageId: string) {
  const [m] = await tx
    .select({
      leadId: messages.leadId,
      sentBy: messages.sentBy,
      error: messages.error,
      ownerId: leads.ownerId,
    })
    .from(messages)
    .innerJoin(leads, eq(leads.id, messages.leadId))
    .where(eq(messages.id, messageId));
  if (!m) return;
  await notify(tx, tenantId, [m.sentBy, m.ownerId], "message_failed", m.leadId, {
    messageId,
    reason: failReason(m.error),
  });
}

/**
 * M14: send a failed message again. The same checks as a new send apply (lead in scope, a mobile
 * number, WhatsApp consent), so a retry can never reach someone who withdrew consent.
 */
export async function retryMessage(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  messageId: string,
) {
  const [m] = await tx.select().from(messages).where(eq(messages.id, messageId));
  if (!m) throw new NotFoundError();
  const lead = await getVisibleLead(tx, ctx, m.leadId);
  if (m.status !== "failed") throw new ValidationError("Only a failed message can be sent again.");
  // M29: a free reply may only go inside WhatsApp's 24-hour window after the buyer's last message.
  if (m.kind === "text") {
    const [th] = await tx
      .select({ lastInboundAt: waThreads.lastInboundAt })
      .from(waThreads)
      .where(eq(waThreads.leadId, m.leadId));
    if (!windowOpen(th?.lastInboundAt ?? null))
      throw new ValidationError(
        "More than 24 hours have passed since the buyer's last message. Send a template instead.",
      );
  }
  const contact = (await tx.select().from(contacts).where(eq(contacts.id, lead.contactId)))[0];
  if (!contact?.phoneEnc || contact.anonymizedAt)
    throw new ValidationError("This lead has no mobile number.");
  if (!(await hasWhatsappConsent(tx, contact.id)))
    throw new ValidationError(
      "This buyer hasn't agreed to WhatsApp messages. Record their consent first.",
    );
  await tx
    .update(messages)
    .set({ status: "queued", error: null, failedAt: null, attempts: 0 })
    .where(and(eq(messages.id, m.id), eq(messages.status, "failed")));
  await addActivity(
    tx,
    ctx.tenantId,
    lead.id,
    ctx.userId,
    "whatsapp",
    {
      messageId: m.id,
      template: m.templateName ?? null,
      ...(m.kind === "text" ? { reply: true } : {}),
      retry: 1,
    },
    false,
  );
  await record(tx, actor, {
    action: "message.retry",
    entityType: "message",
    entityId: m.id,
    before: { status: "failed", reason: failReason(m.error) },
    after: { status: "queued" },
  });
  return { id: m.id };
}

/** Apply delivery receipts. Status only moves forward; unknown ids are ignored. */
export async function applyWaStatuses(tenantId: string, updates: WaStatusUpdate[]) {
  if (!updates.length) return 0;
  return withTenant({ tenantId }, async (tx) => {
    let n = 0;
    for (const u of updates) {
      const [m] = await tx
        .select({ id: messages.id, status: messages.status })
        .from(messages)
        .where(eq(messages.providerMessageId, u.providerMessageId))
        .limit(1);
      if (!m) continue;
      if (
        m.status === "failed" ||
        MESSAGE_RANK[u.status] <= MESSAGE_RANK[m.status as MessageStatus]
      )
        continue;
      await tx
        .update(messages)
        .set({
          status: u.status,
          ...(u.status === "delivered" ? { deliveredAt: u.at } : {}),
          ...(u.status === "read" ? { readAt: u.at } : {}),
          ...(u.status === "failed" ? { failedAt: u.at, error: u.error } : {}),
        })
        .where(eq(messages.id, m.id));
      if (u.status === "failed") await notifyFailed(tx, tenantId, m.id);
      n++;
    }
    return n;
  });
}

// ---- Calls -----------------------------------------------------------------------------------------

async function dialer(tx: Tx, tenantId: string) {
  const s = (await tx.select().from(tenantSettings).limit(1))[0];
  if (
    s?.telProvider === "exotel" &&
    s.telAccountSid &&
    s.telApiKeyEnc &&
    s.telApiTokenEnc &&
    s.telCallerId
  )
    return pickDialer({
      accountSid: s.telAccountSid,
      subdomain: s.telSubdomain ?? "api.exotel.com",
      apiKey: await decryptField(tx, tenantId, TEL_API_KEY, s.telApiKeyEnc),
      apiToken: await decryptField(tx, tenantId, TEL_API_TOKEN, s.telApiTokenEnc),
      callerId: s.telCallerId,
    });
  return pickDialer(null);
}

export async function callingMode(tx: Tx, tenantId: string): Promise<"bridge" | "none"> {
  return (await dialer(tx, tenantId)).kind === "none" ? "none" : "bridge";
}

/**
 * Click-to-call through the provider bridge: rings the agent's own mobile, then the buyer. Works
 * for masked users because neither number reaches the browser. Returns the call id for the outcome
 * dialog.
 */
export async function startBridgeCall(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  leadId: string,
  statusUrl: (hookToken: string) => string,
) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const contact = (await tx.select().from(contacts).where(eq(contacts.id, lead.contactId)))[0]!;
  const buyer = await decryptOptional(tx, ctx.tenantId, F.phone, contact.phoneEnc);
  if (!buyer || contact.anonymizedAt) throw new ValidationError("This lead has no mobile number.");
  const me = (
    await tx
      .select({ phoneEnc: memberships.phoneEnc })
      .from(memberships)
      .where(eq(memberships.userId, ctx.userId))
  )[0];
  const agent = await decryptOptional(tx, ctx.tenantId, MEMBER_PHONE, me?.phoneEnc ?? null);
  if (!agent)
    throw new ValidationError("Add your own mobile number in Settings → Security to make calls.");
  const d = await dialer(tx, ctx.tenantId);
  const s = (await tx.select().from(tenantSettings).limit(1))[0];
  const hook = s?.telHookTokenEnc
    ? await decryptField(tx, ctx.tenantId, TEL_HOOK, s.telHookTokenEnc)
    : null;
  let providerCallId: string;
  try {
    providerCallId = await bridgeCall(d, {
      agent,
      buyer,
      statusUrl: hook ? statusUrl(hook) : null,
    });
  } catch (e) {
    if (e instanceof CallError && e.code === "not_configured")
      throw new ValidationError("Calling isn't set up for your firm yet. Ask an admin.");
    throw new ValidationError("The call couldn't be connected. Try again in a minute.");
  }
  const id = uuidv7();
  await tx.insert(calls).values({
    id,
    tenantId: ctx.tenantId,
    leadId,
    userId: ctx.userId,
    via: "bridge",
    provider: d.kind,
    providerCallId,
    status: "ringing",
  });
  await record(tx, actor, {
    action: "call.start",
    entityType: "call",
    entityId: id,
    after: { leadId, via: "bridge", provider: d.kind, buyer: maskPhone(buyer) },
  });
  return { id };
}

export const callOutcomeInput = z.object({
  callId: z.uuid().nullable().default(null),
  leadId: z.uuid(),
  outcome: z.enum(CALL_OUTCOMES),
  note: freeText(1000).nullable().default(null),
  durationMinutes: z.coerce.number().int().min(0).max(240).nullable().default(null),
  followUp: z
    .object({ dueAt: istDateTime, title: freeText(200).pipe(z.string().min(1)) })
    .nullable()
    .default(null),
});

/**
 * Log what happened on a call: after a bridge call (callId) or a call made from the phone. A call
 * where someone spoke stops the first-response clock; an unreached one does not.
 */
export async function logCallOutcome(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  input: z.output<typeof callOutcomeInput>,
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  let callId = input.callId;
  if (callId) {
    const c = (
      await tx
        .select()
        .from(calls)
        .where(and(eq(calls.id, callId), eq(calls.leadId, lead.id), eq(calls.userId, ctx.userId)))
    )[0];
    if (!c) throw new NotFoundError();
    if (c.outcome) throw new ValidationError("This call already has an outcome.");
    await tx
      .update(calls)
      .set({
        outcome: input.outcome,
        note: input.note,
        durationSeconds:
          c.durationSeconds ?? (input.durationMinutes !== null ? input.durationMinutes * 60 : null),
        endedAt: c.endedAt ?? new Date(),
        status:
          c.status === "ringing" || c.status === "initiated" ? statusFor(input.outcome) : c.status,
      })
      .where(eq(calls.id, callId));
  } else {
    callId = uuidv7();
    await tx.insert(calls).values({
      id: callId,
      tenantId: ctx.tenantId,
      leadId: lead.id,
      userId: ctx.userId,
      via: "manual",
      status: statusFor(input.outcome),
      outcome: input.outcome,
      note: input.note,
      durationSeconds: input.durationMinutes !== null ? input.durationMinutes * 60 : null,
      endedAt: new Date(),
    });
  }
  const reached = !UNREACHED_OUTCOMES.includes(input.outcome);
  await addActivity(
    tx,
    ctx.tenantId,
    lead.id,
    ctx.userId,
    "call",
    { callId, outcome: input.outcome },
    reached,
  );
  let taskId: string | null = null;
  if (input.followUp)
    taskId = (
      await createTask(tx, ctx, actor, lead.id, {
        title: input.followUp.title,
        kind: "call",
        priority: "normal",
        dueAt: input.followUp.dueAt,
        assigneeId: ctx.userId === lead.ownerId || !lead.ownerId ? ctx.userId : lead.ownerId,
      })
    ).id;
  await record(tx, actor, {
    action: "call.log",
    entityType: "call",
    entityId: callId,
    after: {
      leadId: lead.id,
      outcome: input.outcome,
      durationMinutes: input.durationMinutes,
      taskId,
    },
  });
  return { callId, taskId };
}

function statusFor(o: CallOutcome) {
  return o === "no_answer" || o === "switched_off"
    ? ("no_answer" as const)
    : o === "busy"
      ? ("busy" as const)
      : o === "wrong_number"
        ? ("failed" as const)
        : ("completed" as const);
}

export async function applyCallStatus(tenantId: string, u: CallStatusUpdate) {
  return withTenant({ tenantId }, async (tx) => {
    const r = await tx
      .update(calls)
      .set({ status: u.status, durationSeconds: u.durationSeconds, endedAt: new Date() })
      .where(eq(calls.providerCallId, u.providerCallId))
      .returning({ id: calls.id });
    return r.length;
  });
}

// ---- Hook tokens (WhatsApp status, telephony status) -----------------------------------------------

export const hookHash = (tenantId: string, kind: "wa" | "tel", token: string) =>
  blindIndex(tenantId, "identifier", `${kind}:${token}`);

/** Find the tenant whose status-webhook token this is (tenant from the prefix, proven by hash). */
export async function resolveHook(kind: "wa" | "tel", token: string, tenantId: string | null) {
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    const want = kind === "wa" ? s?.waHookTokenHash : s?.telHookTokenHash;
    if (!s || !want || want !== hookHash(tenantId, kind, token)) return null;
    const appSecret =
      kind === "wa" && s.waAppSecretEnc
        ? await decryptField(tx, tenantId, WA_APP_SECRET, s.waAppSecretEnc)
        : null;
    return { tenantId, appSecret };
  });
}

// ---- My day ------------------------------------------------------------------------------------------

/** Open tasks for the agenda, through lead scope, oldest due first. */
export async function openTasks(
  tx: Tx,
  ctx: PolicySubject,
  where: { assigneeId?: string; before?: Date; leadId?: string },
  limit = 100,
) {
  const conds: (SQL | undefined)[] = [isNull(tasks.doneAt), leadVisible(ctx)];
  if (where.assigneeId) conds.push(eq(tasks.assigneeId, where.assigneeId));
  if (where.before) conds.push(lt(tasks.dueAt, where.before));
  if (where.leadId) conds.push(eq(tasks.leadId, where.leadId));
  return tx
    .select({
      id: tasks.id,
      leadId: tasks.leadId,
      leadName: contacts.name,
      title: tasks.title,
      kind: tasks.kind,
      priority: tasks.priority,
      dueAt: tasks.dueAt,
      assigneeId: tasks.assigneeId,
      assigneeName: users.name,
    })
    .from(tasks)
    .innerJoin(leads, eq(leads.id, tasks.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(users, eq(users.id, tasks.assigneeId))
    .where(and(...conds))
    .orderBy(asc(tasks.dueAt))
    .limit(limit);
}

export async function visitsBetween(
  tx: Tx,
  ctx: PolicySubject,
  from: Date,
  to: Date,
  where: { agentId?: string; leadId?: string; open?: boolean } = {},
  limit = 200,
) {
  const conds: (SQL | undefined)[] = [
    gte(siteVisits.scheduledAt, from),
    lt(siteVisits.scheduledAt, to),
    leadVisible(ctx),
  ];
  if (where.agentId) conds.push(eq(siteVisits.agentId, where.agentId));
  if (where.leadId) conds.push(eq(siteVisits.leadId, where.leadId));
  if (where.open) conds.push(inArray(siteVisits.status, [...OPEN_VISIT_STATUSES]));
  return tx
    .select({
      id: siteVisits.id,
      leadId: siteVisits.leadId,
      leadName: contacts.name,
      projectId: siteVisits.projectId,
      projectName: projects.name,
      agentId: siteVisits.agentId,
      agentName: users.name,
      scheduledAt: siteVisits.scheduledAt,
      durationMinutes: siteVisits.durationMinutes,
      status: siteVisits.status,
      pickup: siteVisits.pickup,
      hasPickupAddress: sql<boolean>`${siteVisits.pickupAddressEnc} IS NOT NULL`,
      pickupAt: siteVisits.pickupAt,
      pickupNote: siteVisits.pickupNote,
      interest: siteVisits.interest,
      rating: siteVisits.rating,
      feedback: siteVisits.feedback,
      // M31 visit day.
      mine: sql<boolean>`${siteVisits.agentId} = ${ctx.userId}`,
      stage: siteVisits.stage,
      startedAt: siteVisits.startedAt,
      arrivedAt: siteVisits.arrivedAt,
      checkinDistanceM: siteVisits.checkinDistanceM,
      checkinNoLocation: siteVisits.checkinNoLocation,
      liked: siteVisits.liked,
      concerns: siteVisits.concerns,
      nextStep: siteVisits.nextStep,
      buyerRating: siteVisits.buyerRating,
      buyerComment: siteVisits.buyerComment,
      ratingOpen: sql<boolean>`(${siteVisits.ratingTokenEnc} IS NOT NULL AND ${siteVisits.buyerRatedAt} IS NULL AND ${siteVisits.ratingExpiresAt} > now())`,
      stageName: pipelineStages.name,
      stageTone: pipelineStages.tone,
    })
    .from(siteVisits)
    .innerJoin(leads, eq(leads.id, siteVisits.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .leftJoin(projects, eq(projects.id, siteVisits.projectId))
    .leftJoin(users, eq(users.id, siteVisits.agentId))
    .where(and(...conds))
    .orderBy(asc(siteVisits.scheduledAt))
    .limit(limit);
}

/** Decrypt a visit's pickup address for someone who may see the visit (agent or scope). */
export async function pickupAddressOf(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  visitId: string,
) {
  const { visit } = await getVisibleVisit(tx, ctx, visitId);
  return decryptOptional(tx, ctx.tenantId, PICKUP_ADDRESS, visit.pickupAddressEnc);
}

export const memberPhoneInput = z.object({
  phone: z
    .string()
    .trim()
    .max(20)
    .transform((v, c) => {
      if (!v) return null;
      const p = normalizePhone(v);
      if (!p) {
        c.addIssue({ code: "custom", message: "Enter a valid mobile number." });
        return z.NEVER;
      }
      return p;
    }),
});

export async function setMemberPhone(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  phone: string | null,
) {
  await tx
    .update(memberships)
    .set({ phoneEnc: await encryptOptional(tx, ctx.tenantId, MEMBER_PHONE, phone) })
    .where(eq(memberships.userId, ctx.userId));
  await record(tx, actor, {
    action: "member.phone.update",
    entityType: "membership",
    entityId: ctx.userId,
    after: { phone: phone ? maskPhone(phone) : null },
  });
}
