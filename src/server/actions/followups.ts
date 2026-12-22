"use server";
import { SCORE_BANDS } from "@/lib/lead-score";
import { and, count, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { diff, record } from "@/server/audit";
import { decryptField, encryptField } from "@/server/crypto";
import {
  memberships,
  messageTemplates,
  pipelineStages,
  smartLists,
  tenantSettings,
} from "@/server/db/schema";
import {
  TEL_API_KEY,
  TEL_API_TOKEN,
  TEL_HOOK,
  WA_APP_SECRET,
  WA_HOOK,
  WA_TOKEN,
  callOutcomeInput,
  createTask,
  deleteTask,
  getVisibleVisit,
  hookHash,
  logCallOutcome,
  memberPhoneInput,
  pickupAddressOf,
  queueMessage,
  retryMessage,
  rescheduleVisit,
  scheduleVisit,
  sendMessageInput,
  setMemberPhone,
  setTaskDone,
  setVisitStatus,
  startBridgeCall,
  taskFields,
  updateTask,
  visitFields,
  visitOutcome,
} from "@/server/domain/followups";
import { newSourceToken } from "@/server/domain/inbound";
import { env } from "@/server/env";
import { placeholderCount } from "@/server/integrations/whatsapp";
import { scheduleMessage } from "@/server/jobs/messages";
import { checkIn, checkInInput, startVisit } from "@/server/domain/visit-day";
import { RATING_TOKEN, ratingUrl } from "@/server/domain/visit-rating";
import { defineAction } from "@/server/ops/define";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can } from "@/server/policy";
import {
  FOLLOWUP_FILTERS,
  MAX_SMART_LISTS,
  TEMPLATE_CATEGORIES,
  TEMPLATE_FIELDS,
  TEMPLATE_LANGUAGES,
} from "@/lib/followup-options";
import { LEAD_SOURCES } from "@/lib/lead-options";
import { uuidv7 } from "@/lib/uuid";
import { freeText, noAadhaar } from "@/lib/validation";

const probeDue = "2030-01-01T10:00";

// ---- Tasks -----------------------------------------------------------------------------------------

export const createTaskAction = defineAction({
  name: "tasks.create",
  auth: "tenant",
  permission: "task.manage",
  input: taskFields.extend({ leadId: z.uuid() }),
  probe: (b) => [
    { leadId: b.leadId, title: "Probe", dueAt: probeDue },
    { leadId: b.leadId, title: "Probe", dueAt: probeDue, assigneeId: b.agentUserId },
  ],
  handler: ({ tx, ctx, input, actor }) => {
    const { leadId, ...fields } = input;
    return createTask(tx, ctx, actor, leadId, fields);
  },
});

export const updateTaskAction = defineAction({
  name: "tasks.update",
  auth: "tenant",
  permission: "task.manage",
  input: taskFields.extend({ taskId: z.uuid() }),
  probe: (b) => ({ taskId: b.taskId, title: "Probe", dueAt: probeDue }),
  handler: async ({ tx, ctx, input, actor }) => {
    const { taskId, ...fields } = input;
    await updateTask(tx, ctx, actor, taskId, fields);
    return { ok: true };
  },
});

export const setTaskDoneAction = defineAction({
  name: "tasks.setDone",
  auth: "tenant",
  permission: "task.manage",
  input: z.object({ taskId: z.uuid(), done: z.boolean() }),
  probe: (b) => ({ taskId: b.taskId, done: true }),
  handler: async ({ tx, ctx, input, actor }) => {
    await setTaskDone(tx, ctx, actor, input.taskId, input.done);
    return { ok: true };
  },
});

export const deleteTaskAction = defineAction({
  name: "tasks.delete",
  auth: "tenant",
  permission: "task.manage",
  input: z.object({ taskId: z.uuid() }),
  probe: (b) => ({ taskId: b.taskId }),
  handler: async ({ tx, ctx, input, actor }) => {
    await deleteTask(tx, ctx, actor, input.taskId);
    return { ok: true };
  },
});

// ---- Site visits -------------------------------------------------------------------------------------

export const scheduleVisitAction = defineAction({
  name: "visits.create",
  auth: "tenant",
  permission: "visit.manage",
  input: visitFields.and(
    z.object({ leadId: z.uuid(), confirmTemplateId: z.uuid().nullable().default(null) }),
  ),
  probe: (b) => [
    { leadId: b.leadId, scheduledAt: probeDue },
    { leadId: b.leadId, scheduledAt: probeDue, projectId: b.projectId, agentId: b.agentUserId },
    { leadId: b.leadId, scheduledAt: probeDue, confirmTemplateId: b.templateId },
  ],
  handler: async ({ tx, ctx, input, actor }) => {
    const { leadId, confirmTemplateId, ...fields } = input;
    const { id } = await scheduleVisit(tx, ctx, actor, leadId, fields);
    let messageId: string | null = null;
    if (confirmTemplateId && can(ctx, "lead.update")) {
      messageId = (
        await queueMessage(tx, ctx, actor, {
          leadId,
          templateId: confirmTemplateId,
          visitId: id,
          custom: [],
        })
      ).id;
    }
    if (messageId) await scheduleMessage(ctx.tenantId, messageId);
    return { id, messageId };
  },
});

export const rescheduleVisitAction = defineAction({
  name: "visits.reschedule",
  auth: "tenant",
  permission: "visit.manage",
  input: visitFields.and(z.object({ visitId: z.uuid() })),
  probe: (b) => ({ visitId: b.visitId, scheduledAt: probeDue }),
  handler: async ({ tx, ctx, input, actor }) => {
    const { visitId, ...fields } = input;
    await rescheduleVisit(tx, ctx, actor, visitId, fields);
    return { ok: true };
  },
});

export const setVisitStatusAction = defineAction({
  name: "visits.setStatus",
  auth: "tenant",
  permission: "visit.manage",
  input: z.object({ visitId: z.uuid(), outcome: visitOutcome }),
  probe: (b) => ({ visitId: b.visitId, outcome: { status: "cancelled" } }),
  handler: async ({ tx, ctx, input, actor }) => {
    await setVisitStatus(tx, ctx, actor, input.visitId, input.outcome);
    return { ok: true };
  },
});

/** The pickup address is shown only on request, to people who can see the visit, and audited. */
export const revealPickupAction = defineAction({
  name: "visits.pickupAddress",
  auth: "tenant",
  permission: "visit.read",
  input: z.object({ visitId: z.uuid() }),
  probe: (b) => ({ visitId: b.visitId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const address = await pickupAddressOf(tx, ctx, input.visitId);
    const { visit } = await getVisibleVisit(tx, ctx, input.visitId);
    await record(tx, actor, {
      action: "visit.pickup.view",
      entityType: "site_visit",
      entityId: input.visitId,
      after: { leadId: visit.leadId },
    });
    return { address };
  },
});

// ---- WhatsApp ---------------------------------------------------------------------------------------

export const sendMessageAction = defineAction({
  name: "messages.send",
  auth: "tenant",
  permission: "lead.update",
  input: sendMessageInput,
  rateLimit: { limit: 60, windowSeconds: 600 },
  probe: (b) => [
    { leadId: b.leadId, templateId: b.templateId },
    { leadId: b.leadId, templateId: b.templateId, visitId: b.visitId },
  ],
  handler: async ({ tx, ctx, input, actor }) => {
    const { id } = await queueMessage(tx, ctx, actor, input);
    await scheduleMessage(ctx.tenantId, id);
    return { id };
  },
});

/** M14: send a failed WhatsApp message again, after the same consent and number checks. */
export const retryMessageAction = defineAction({
  name: "messages.retry",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ messageId: z.uuid() }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ messageId: b.messageId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const { id } = await retryMessage(tx, ctx, actor, input.messageId);
    await scheduleMessage(ctx.tenantId, id);
    return { id };
  },
});

// ---- Calls -----------------------------------------------------------------------------------------

export const startCallAction = defineAction({
  name: "calls.start",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ leadId: z.uuid() }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ leadId: b.leadId }),
  handler: ({ tx, ctx, input, actor }) =>
    startBridgeCall(tx, ctx, actor, input.leadId, (hook) =>
      new URL(`/api/hooks/tel/${hook}`, env().APP_URL).toString(),
    ),
});

export const logCallAction = defineAction({
  name: "calls.log",
  auth: "tenant",
  permission: "lead.update",
  input: callOutcomeInput,
  probe: (b) => [
    { leadId: b.leadId, outcome: "interested" },
    { leadId: b.leadId, callId: b.callId, outcome: "interested" },
  ],
  handler: ({ tx, ctx, input, actor }) => logCallOutcome(tx, ctx, actor, input),
});

export const setCallPhoneAction = defineAction({
  name: "account.setCallPhone",
  auth: "tenant",
  permission: "app.access",
  input: memberPhoneInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own membership row (user id from the session).",
  handler: async ({ tx, ctx, input, actor }) => {
    await setMemberPhone(tx, ctx, actor, input.phone);
    return { ok: true };
  },
});

// ---- Templates (Settings → WhatsApp) -----------------------------------------------------------------

const templateInput = z
  .object({
    name: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{1,60}$/, "Lowercase letters, digits and _ only, as in WhatsApp Manager."),
    label: z.string().trim().min(2).max(60).pipe(noAadhaar),
    language: z.enum(TEMPLATE_LANGUAGES).default("en"),
    category: z.enum(TEMPLATE_CATEGORIES).default("utility"),
    body: freeText(1024).pipe(z.string().min(2)),
    variables: z
      .array(
        z.object({
          field: z.enum(TEMPLATE_FIELDS),
          fallback: freeText(60)
            .nullable()
            .default(null)
            .transform((v) => v || null),
        }),
      )
      .max(10)
      .default([]),
    active: z.boolean().default(true),
  })
  .superRefine((v, c) => {
    if (placeholderCount(v.body) !== v.variables.length)
      c.addIssue({
        code: "custom",
        path: ["variables"],
        message: "Give every {{n}} in the text a value.",
      });
  });

const templateAudit = (t: typeof messageTemplates.$inferSelect) => ({
  name: t.name,
  label: t.label,
  language: t.language,
  category: t.category,
  body: t.body,
  variables: t.variables,
  active: t.active,
});

export const createTemplateAction = defineAction({
  name: "templates.create",
  auth: "tenant",
  permission: "settings.manage",
  input: templateInput,
  probe: () => ({ name: "probe", label: "Probe", body: "Hi" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const n = (await tx.select({ n: count() }).from(messageTemplates))[0]?.n ?? 0;
    if (n >= 100) throw new ValidationError("A firm can have up to 100 templates.");
    const dup = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(
        and(eq(messageTemplates.name, input.name), eq(messageTemplates.language, input.language)),
      );
    if (dup.length)
      throw new ValidationError("That template already exists.", { name: ["Taken."] });
    const [t] = await tx
      .insert(messageTemplates)
      .values({ id: uuidv7(), tenantId: ctx.tenantId, createdBy: ctx.userId, ...input })
      .returning();
    await record(tx, actor, {
      action: "template.create",
      entityType: "message_template",
      entityId: t!.id,
      after: templateAudit(t!),
    });
    return { id: t!.id };
  },
});

export const updateTemplateAction = defineAction({
  name: "templates.update",
  auth: "tenant",
  permission: "settings.manage",
  input: templateInput.and(z.object({ templateId: z.uuid() })),
  probe: (b) => ({ templateId: b.templateId, name: "probe", label: "Probe", body: "Hi" }),
  handler: async ({ tx, input, actor }) => {
    const { templateId, ...v } = input;
    const before = (
      await tx.select().from(messageTemplates).where(eq(messageTemplates.id, templateId))
    )[0];
    if (!before) throw new NotFoundError();
    const [t] = await tx
      .update(messageTemplates)
      .set(v)
      .where(eq(messageTemplates.id, templateId))
      .returning();
    await record(tx, actor, {
      action: "template.update",
      entityType: "message_template",
      entityId: templateId,
      ...diff(templateAudit(before), templateAudit(t!)),
    });
    return { ok: true };
  },
});

export const deleteTemplateAction = defineAction({
  name: "templates.delete",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ templateId: z.uuid() }),
  probe: (b) => ({ templateId: b.templateId }),
  handler: async ({ tx, input, actor }) => {
    const [t] = await tx
      .delete(messageTemplates)
      .where(eq(messageTemplates.id, input.templateId))
      .returning();
    if (!t) throw new NotFoundError();
    await record(tx, actor, {
      action: "template.delete",
      entityType: "message_template",
      entityId: t.id,
      before: templateAudit(t),
    });
    return { ok: true };
  },
});

// ---- Integrations (Settings → WhatsApp and calling) ------------------------------------------------

const secret = z.string().trim().max(600).pipe(noAadhaar);

export const updateWhatsappAction = defineAction({
  name: "integrations.whatsapp",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({
    phoneNumberId: z
      .string()
      .trim()
      .regex(/^\d{0,30}$/, "Digits only, from WhatsApp Manager."),
    /** Write-only: empty keeps the stored value. */
    token: secret.default(""),
    appSecret: secret.default(""),
    disconnect: z.boolean().default(false),
  }),
  probe: null,
  probeExemptReason: "Writes only the caller's own tenant_settings row (tenant from the session).",
  handler: async ({ tx, ctx, input, actor }) => {
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    if (!s) throw new NotFoundError();
    const set: Partial<typeof tenantSettings.$inferInsert> = input.disconnect
      ? { waPhoneNumberId: null, waTokenEnc: null, waAppSecretEnc: null }
      : { waPhoneNumberId: input.phoneNumberId || null };
    if (!input.disconnect && input.token)
      set.waTokenEnc = await encryptField(tx, ctx.tenantId, WA_TOKEN, input.token);
    if (!input.disconnect && input.appSecret)
      set.waAppSecretEnc = await encryptField(tx, ctx.tenantId, WA_APP_SECRET, input.appSecret);
    if (!s.waHookTokenHash) {
      const hook = newSourceToken(ctx.tenantId);
      set.waHookTokenHash = hookHash(ctx.tenantId, "wa", hook);
      set.waHookTokenEnc = await encryptField(tx, ctx.tenantId, WA_HOOK, hook);
    }
    await tx.update(tenantSettings).set(set);
    await record(tx, actor, {
      action: "settings.whatsapp.update",
      entityType: "tenant_settings",
      entityId: ctx.tenantId,
      after: {
        phoneNumberId: input.disconnect ? null : input.phoneNumberId || null,
        tokenChanged: Boolean(input.token),
        appSecretChanged: Boolean(input.appSecret),
        disconnected: input.disconnect,
      },
    });
    return { ok: true };
  },
});

export const updateTelephonyAction = defineAction({
  name: "integrations.telephony",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({
    provider: z.enum(["none", "exotel"]),
    accountSid: z
      .string()
      .trim()
      .regex(/^[\w-]{0,64}$/),
    subdomain: z
      .string()
      .trim()
      .regex(
        /^(api\.exotel\.com|api\.in\.exotel\.com|ccm-api\.exotel\.com)?$/,
        "Pick your Exotel region.",
      ),
    callerId: z
      .string()
      .trim()
      .regex(/^\+?\d{0,15}$/, "Your Exophone, digits only."),
    apiKey: secret.default(""),
    apiToken: secret.default(""),
  }),
  probe: null,
  probeExemptReason: "Writes only the caller's own tenant_settings row (tenant from the session).",
  handler: async ({ tx, ctx, input, actor }) => {
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    if (!s) throw new NotFoundError();
    const set: Partial<typeof tenantSettings.$inferInsert> = {
      telProvider: input.provider,
      telAccountSid: input.accountSid || null,
      telSubdomain: input.subdomain || null,
      telCallerId: input.callerId || null,
    };
    if (input.provider === "none") {
      set.telApiKeyEnc = null;
      set.telApiTokenEnc = null;
    } else {
      if (input.apiKey)
        set.telApiKeyEnc = await encryptField(tx, ctx.tenantId, TEL_API_KEY, input.apiKey);
      if (input.apiToken)
        set.telApiTokenEnc = await encryptField(tx, ctx.tenantId, TEL_API_TOKEN, input.apiToken);
      if (
        !input.accountSid ||
        !input.callerId ||
        (!input.apiKey && !s.telApiKeyEnc) ||
        (!input.apiToken && !s.telApiTokenEnc)
      )
        throw new ValidationError("Fill in the account SID, Exophone, API key and token.");
    }
    if (!s.telHookTokenHash) {
      const hook = newSourceToken(ctx.tenantId);
      set.telHookTokenHash = hookHash(ctx.tenantId, "tel", hook);
      set.telHookTokenEnc = await encryptField(tx, ctx.tenantId, TEL_HOOK, hook);
    }
    await tx.update(tenantSettings).set(set);
    await record(tx, actor, {
      action: "settings.telephony.update",
      entityType: "tenant_settings",
      entityId: ctx.tenantId,
      ...diff(
        { provider: s.telProvider, accountSid: s.telAccountSid, callerId: s.telCallerId },
        {
          provider: input.provider,
          accountSid: input.accountSid || null,
          callerId: input.callerId || null,
        },
      ),
    });
    return { ok: true };
  },
});

export const rotateHookAction = defineAction({
  name: "integrations.rotateHook",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ kind: z.enum(["wa", "tel"]) }),
  probe: null,
  probeExemptReason: "Writes only the caller's own tenant_settings row (tenant from the session).",
  handler: async ({ tx, ctx, input, actor }) => {
    const hook = newSourceToken(ctx.tenantId);
    const hash = hookHash(ctx.tenantId, input.kind, hook);
    await tx.update(tenantSettings).set(
      input.kind === "wa"
        ? {
            waHookTokenHash: hash,
            waHookTokenEnc: await encryptField(tx, ctx.tenantId, WA_HOOK, hook),
          }
        : {
            telHookTokenHash: hash,
            telHookTokenEnc: await encryptField(tx, ctx.tenantId, TEL_HOOK, hook),
          },
    );
    await record(tx, actor, {
      action: `settings.${input.kind === "wa" ? "whatsapp" : "telephony"}.rotate`,
      entityType: "tenant_settings",
      entityId: ctx.tenantId,
      after: { rotated: true },
    });
    return { ok: true };
  },
});

// ---- Smart lists ------------------------------------------------------------------------------------

const listFilters = z
  .object({
    view: z.enum(["open", "waiting", "won", "lost", "all"]).optional(),
    stageId: z.uuid().optional(),
    ownerId: z.union([z.uuid(), z.literal("none"), z.literal("me")]).optional(),
    source: z.enum(LEAD_SOURCES).optional(),
    tag: z.string().trim().toLowerCase().max(30).optional(),
    idle: z.enum(["3", "7", "14", "30"]).optional(),
    followup: z.enum(FOLLOWUP_FILTERS).optional(),
    band: z.enum(SCORE_BANDS).optional(),
    sort: z.enum(["recent", "score"]).optional(),
  })
  .strict();

export const createSmartListAction = defineAction({
  name: "smartLists.create",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({
    name: z.string().trim().min(2).max(40).pipe(noAadhaar),
    filters: listFilters,
    shared: z.boolean().default(false),
  }),
  probe: (b) => ({ name: "Probe", filters: { stageId: b.stageId, ownerId: b.ownerUserId } }),
  handler: async ({ tx, ctx, input, actor }) => {
    if (input.shared && !can(ctx, "settings.manage"))
      throw new ValidationError("Only admins can share lists with the firm.");
    const mine = await tx
      .select({ n: count() })
      .from(smartLists)
      .where(or(eq(smartLists.userId, ctx.userId), isNull(smartLists.userId)));
    if ((mine[0]?.n ?? 0) >= MAX_SMART_LISTS)
      throw new ValidationError(`You can keep up to ${MAX_SMART_LISTS} lists.`);
    const filters = Object.fromEntries(
      Object.entries(input.filters).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
    if (!Object.keys(filters).length) throw new ValidationError("Pick at least one filter first.");
    // Saved ids must belong to this firm (RLS hides other firms' rows, so a foreign id finds nothing).
    if (input.filters.stageId) {
      const [stage] = await tx
        .select({ id: pipelineStages.id })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, input.filters.stageId));
      if (!stage) throw new NotFoundError();
    }
    const ownerId = input.filters.ownerId;
    if (ownerId && ownerId !== "me" && ownerId !== "none") {
      const [member] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.userId, ownerId), eq(memberships.tenantId, ctx.tenantId)));
      if (!member) throw new NotFoundError();
    }
    const id = uuidv7();
    await tx.insert(smartLists).values({
      id,
      tenantId: ctx.tenantId,
      userId: input.shared ? null : ctx.userId,
      name: input.name,
      filters,
      createdBy: ctx.userId,
    });
    await record(tx, actor, {
      action: "smart_list.create",
      entityType: "smart_list",
      entityId: id,
      after: { name: input.name, filters, shared: input.shared },
    });
    return { id };
  },
});

export const deleteSmartListAction = defineAction({
  name: "smartLists.delete",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ listId: z.uuid() }),
  probe: (b) => ({ listId: b.smartListId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const l = (await tx.select().from(smartLists).where(eq(smartLists.id, input.listId)))[0];
    if (!l) throw new NotFoundError();
    if (l.userId ? l.userId !== ctx.userId : !can(ctx, "settings.manage"))
      throw new NotFoundError();
    await tx.delete(smartLists).where(eq(smartLists.id, l.id));
    await record(tx, actor, {
      action: "smart_list.delete",
      entityType: "smart_list",
      entityId: l.id,
      before: { name: l.name, filters: l.filters, shared: l.userId === null },
    });
    return { ok: true };
  },
});

// ---- M31 visit day ---------------------------------------------------------------------------------

export const startVisitAction = defineAction({
  name: "visits.start",
  auth: "tenant",
  permission: "visit.manage",
  input: z.object({ visitId: z.uuid() }),
  probe: (b) => ({ visitId: b.visitId }),
  handler: ({ tx, ctx, input, actor }) => startVisit(tx, ctx, actor, input.visitId),
});

export const checkInAction = defineAction({
  name: "visits.checkIn",
  auth: "tenant",
  permission: "visit.manage",
  input: checkInInput,
  probe: (b) => ({ visitId: b.visitId, position: null }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => checkIn(tx, ctx, actor, input),
});

/** The buyer's rating link for a finished visit, to copy or send by hand. Audited. */
export const visitRatingLinkAction = defineAction({
  name: "visits.ratingLink",
  auth: "tenant",
  permission: "visit.manage",
  input: z.object({ visitId: z.uuid() }),
  probe: (b) => ({ visitId: b.visitId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const { visit } = await getVisibleVisit(tx, ctx, input.visitId);
    if (
      visit.status !== "done" ||
      !visit.ratingTokenEnc ||
      visit.buyerRatedAt ||
      !visit.ratingExpiresAt ||
      visit.ratingExpiresAt <= new Date()
    )
      throw new ValidationError("This visit has no open rating link.");
    await record(tx, actor, {
      action: "visit.rating_link",
      entityType: "site_visit",
      entityId: visit.id,
    });
    return {
      url: ratingUrl(
        env().APP_URL,
        await decryptField(tx, ctx.tenantId, RATING_TOKEN, visit.ratingTokenEnc),
      ),
    };
  },
});
