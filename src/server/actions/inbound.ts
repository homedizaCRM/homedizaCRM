"use server";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { diff, record } from "@/server/audit";
import { decryptField, encryptField } from "@/server/crypto";
import {
  inboundLeads,
  inboundSources,
  notifications,
  projects,
  routingRules,
  teams,
  tenantSettings,
  type WebFormConfig,
} from "@/server/db/schema";
import {
  INBOUND_PAYLOAD,
  SOURCE_APP_SECRET,
  SOURCE_PAGE_TOKEN,
  SOURCE_TOKEN,
  newSourceToken,
  processInbound,
  receiveInbound,
  resolveSource,
  tokenHash,
  tokenSecret,
} from "@/server/domain/inbound";
import { assertRoutable } from "@/server/domain/routing";
import { scheduleInbound } from "@/server/jobs/inbound";
import { defineAction } from "@/server/ops/define";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { Tx } from "@/server/db/client";
import {
  INBOUND_CHANNELS,
  LEAD_SOURCES,
  ROUTING_STRATEGIES,
  type InboundChannel,
} from "@/lib/lead-options";
import { hhmmToMinute } from "@/lib/sla";
import { uuidv7 } from "@/lib/uuid";
import { freeText, noAadhaar } from "@/lib/validation";

const name = z.string().trim().min(2).max(60).pipe(noAadhaar);
const optText = (max: number) =>
  freeText(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

const formConfig = z.object({
  title: z.string().trim().min(2).max(80).pipe(noAadhaar),
  intro: optText(300),
  askEmail: z.boolean().default(true),
  askBudget: z.boolean().default(false),
  askMessage: z.boolean().default(true),
  thanks: optText(200),
});

const DEFAULT_SOURCE: Record<InboundChannel, (typeof LEAD_SOURCES)[number]> = {
  web_form: "website",
  google_ads: "campaign",
  meta: "social",
  portal_email: "portal",
  missed_call: "missed_call",
  webhook: "other",
};

async function assertProject(tx: Tx, id: string | null | undefined) {
  if (!id) return;
  const p = await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, id)).limit(1);
  if (!p[0]) throw new NotFoundError();
}

async function sourceById(tx: Tx, id: string) {
  const s = (await tx.select().from(inboundSources).where(eq(inboundSources.id, id)).limit(1))[0];
  if (!s) throw new NotFoundError();
  return s;
}

/** Audit view of a source: never the token or secrets, only whether they are set. */
const sourceAudit = (s: {
  channel: string;
  name: string;
  leadSource: string;
  subSource: string | null;
  projectId: string | null;
  active: boolean;
  appSecretEnc?: string | null;
  pageTokenEnc?: string | null;
}) => ({
  channel: s.channel,
  name: s.name,
  leadSource: s.leadSource,
  subSource: s.subSource,
  projectId: s.projectId,
  active: s.active,
  metaConfigured: Boolean(s.appSecretEnc && s.pageTokenEnc),
});

export const createSource = defineAction({
  name: "inbound.createSource",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({
    channel: z.enum(INBOUND_CHANNELS),
    name,
    leadSource: z.enum(LEAD_SOURCES).optional(),
    subSource: optText(80),
    projectId: z.uuid().optional().nullable(),
    form: formConfig.optional(),
  }),
  probe: (b) => ({ channel: "web_form", name: "Probe", projectId: b.projectId }),
  handler: async ({ tx, ctx, input, actor }) => {
    await assertProject(tx, input.projectId);
    const count = await tx.select({ n: sql<number>`count(*)::int` }).from(inboundSources);
    if ((count[0]?.n ?? 0) >= 50) throw new ValidationError("A firm can have up to 50 sources.");
    const token = newSourceToken(ctx.tenantId);
    const id = uuidv7();
    const values = {
      id,
      tenantId: ctx.tenantId,
      channel: input.channel,
      name: input.name,
      tokenEnc: await encryptField(tx, ctx.tenantId, SOURCE_TOKEN, token),
      tokenHash: tokenHash(ctx.tenantId, token),
      leadSource: input.leadSource ?? DEFAULT_SOURCE[input.channel],
      subSource: input.subSource,
      projectId: input.projectId ?? null,
      form:
        input.channel === "web_form"
          ? ((input.form ?? {
              title: input.name,
              intro: null,
              askEmail: true,
              askBudget: false,
              askMessage: true,
              thanks: null,
            }) satisfies WebFormConfig)
          : null,
      createdBy: ctx.userId,
    };
    await tx.insert(inboundSources).values(values);
    await record(tx, actor, {
      action: "inbound.source.create",
      entityType: "inbound_source",
      entityId: id,
      after: sourceAudit({ ...values, active: true }),
    });
    return { id };
  },
});

export const updateSource = defineAction({
  name: "inbound.updateSource",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({
    sourceId: z.uuid(),
    name,
    leadSource: z.enum(LEAD_SOURCES),
    subSource: optText(80),
    projectId: z.uuid().optional().nullable(),
    active: z.boolean(),
    form: formConfig.optional(),
    /** Meta only. Empty keeps what is stored. */
    appSecret: z.string().trim().max(200).optional(),
    pageToken: z.string().trim().max(1000).optional(),
  }),
  probe: (b) => ({
    sourceId: b.sourceId,
    name: "Probe",
    leadSource: "other",
    active: true,
    projectId: b.projectId,
  }),
  handler: async ({ tx, ctx, input, actor }) => {
    const before = await sourceById(tx, input.sourceId);
    await assertProject(tx, input.projectId);
    const next = {
      name: input.name,
      leadSource: input.leadSource,
      subSource: input.subSource,
      projectId: input.projectId ?? null,
      active: input.active,
      form: before.channel === "web_form" && input.form ? input.form : before.form,
      appSecretEnc:
        before.channel === "meta" && input.appSecret
          ? await encryptField(tx, ctx.tenantId, SOURCE_APP_SECRET, input.appSecret)
          : before.appSecretEnc,
      pageTokenEnc:
        before.channel === "meta" && input.pageToken
          ? await encryptField(tx, ctx.tenantId, SOURCE_PAGE_TOKEN, input.pageToken)
          : before.pageTokenEnc,
    };
    await tx.update(inboundSources).set(next).where(eq(inboundSources.id, before.id));
    await record(tx, actor, {
      action: "inbound.source.update",
      entityType: "inbound_source",
      entityId: before.id,
      ...diff(sourceAudit(before), sourceAudit({ ...before, ...next })),
    });
    return { ok: true };
  },
});

export const rotateSourceToken = defineAction({
  name: "inbound.rotateToken",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ sourceId: z.uuid() }),
  probe: (b) => ({ sourceId: b.sourceId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const s = await sourceById(tx, input.sourceId);
    const token = newSourceToken(ctx.tenantId);
    await tx
      .update(inboundSources)
      .set({
        tokenEnc: await encryptField(tx, ctx.tenantId, SOURCE_TOKEN, token),
        tokenHash: tokenHash(ctx.tenantId, token),
      })
      .where(eq(inboundSources.id, s.id));
    await record(tx, actor, {
      action: "inbound.source.rotate",
      entityType: "inbound_source",
      entityId: s.id,
      after: { rotated: true },
    });
    return { ok: true };
  },
});

export const deleteSource = defineAction({
  name: "inbound.deleteSource",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ sourceId: z.uuid() }),
  probe: (b) => ({ sourceId: b.sourceId }),
  handler: async ({ tx, input, actor }) => {
    const s = await sourceById(tx, input.sourceId);
    // The inbound log of this source goes with it (ON DELETE CASCADE); leads stay.
    await tx.delete(inboundSources).where(eq(inboundSources.id, s.id));
    await record(tx, actor, {
      action: "inbound.source.delete",
      entityType: "inbound_source",
      entityId: s.id,
      before: sourceAudit(s),
    });
    return { ok: true };
  },
});

/** A fictional sample in the channel's own format, so the whole path can be tried safely. */
function samplePayload(channel: InboundChannel, token: string) {
  const n = String(Math.floor(Math.random() * 90000) + 10000);
  const phone = `+9170009${n}`;
  const name = "Test Lead (sample)";
  const message = "This is a test enquiry sent from Settings.";
  switch (channel) {
    case "web_form":
      return { payload: { body: { name, phone, message } }, externalId: null };
    case "google_ads":
      return {
        payload: {
          body: {
            lead_id: `test-${n}`,
            google_key: tokenSecret(token),
            user_column_data: [
              { column_id: "FULL_NAME", string_value: name },
              { column_id: "PHONE_NUMBER", string_value: phone },
            ],
          },
        },
        externalId: `test-${n}`,
      };
    case "meta":
      return {
        payload: {
          body: { leadgenId: `test-${n}` },
          lead: {
            id: `test-${n}`,
            ad_name: "Test ad",
            field_data: [
              { name: "full_name", values: [name] },
              { name: "phone_number", values: [phone] },
            ],
          },
        },
        externalId: `test-${n}`,
      };
    case "portal_email":
      return {
        payload: {
          body: {
            from: "responses@99acres.example",
            subject: "New response on your listing (test)",
            text: `Name : ${name}\nMobile : ${phone}\nMessage : ${message}`,
          },
        },
        externalId: null,
      };
    case "missed_call":
      return {
        payload: { body: { CallFrom: phone, CallSid: `test-${n}` } },
        externalId: `test-${n}`,
      };
    case "webhook":
      return { payload: { body: { name, phone, message } }, externalId: null };
  }
}

export const sendTestLead = defineAction({
  name: "inbound.sendTest",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ sourceId: z.uuid() }),
  probe: (b) => ({ sourceId: b.sourceId }),
  rateLimit: { limit: 20, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const s = await sourceById(tx, input.sourceId);
    const token = await decryptField(tx, ctx.tenantId, SOURCE_TOKEN, s.tokenEnc);
    const { payload, externalId } = samplePayload(s.channel, token);
    const id = uuidv7();
    await tx.insert(inboundLeads).values({
      id,
      tenantId: ctx.tenantId,
      sourceId: s.id,
      channel: s.channel,
      externalId,
      payloadEnc: await encryptField(tx, ctx.tenantId, INBOUND_PAYLOAD, JSON.stringify(payload)),
    });
    await record(tx, actor, {
      action: "inbound.test",
      entityType: "inbound_lead",
      entityId: id,
      after: { channel: s.channel, sourceId: s.id },
    });
    return { inboundId: id };
  },
});

/** Runs after sendTest's transaction commits: process the sample now so the result shows at once. */
export const processTestLead = defineAction({
  name: "inbound.processTest",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ inboundId: z.uuid() }),
  probe: (b) => ({ inboundId: b.inboundId }),
  handler: async ({ tx, ctx, input }) => {
    const row = (
      await tx
        .select({ id: inboundLeads.id })
        .from(inboundLeads)
        .where(eq(inboundLeads.id, input.inboundId))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundError();
    return processInbound(ctx.tenantId, row.id);
  },
});

export const retryInbound = defineAction({
  name: "inbound.retry",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ inboundId: z.uuid() }),
  probe: (b) => ({ inboundId: b.inboundId }),
  handler: async ({ tx, input, actor }) => {
    const row = (
      await tx.select().from(inboundLeads).where(eq(inboundLeads.id, input.inboundId)).limit(1)
    )[0];
    if (!row) throw new NotFoundError();
    if (row.status !== "failed") throw new ValidationError("Only failed leads can be retried.");
    await tx
      .update(inboundLeads)
      .set({ status: "received", error: null })
      .where(eq(inboundLeads.id, row.id));
    await record(tx, actor, {
      action: "inbound.retry",
      entityType: "inbound_lead",
      entityId: row.id,
      after: { attempts: row.attempts },
    });
    return { inboundId: row.id };
  },
});

// ---- Routing ------------------------------------------------------------------------------------

const ruleInput = z.object({
  name,
  active: z.boolean().default(true),
  match: z.object({
    channels: z.array(z.enum(INBOUND_CHANNELS)).max(10).default([]),
    sources: z.array(z.enum(LEAD_SOURCES)).max(20).default([]),
    sourceIds: z.array(z.uuid()).max(50).default([]),
    projectIds: z.array(z.uuid()).max(50).default([]),
    localities: z.array(z.string().trim().min(2).max(60).pipe(noAadhaar)).max(30).default([]),
  }),
  strategy: z.enum(ROUTING_STRATEGIES).default("round_robin"),
  assigneeIds: z.array(z.uuid()).max(50).default([]),
  teamId: z.uuid().optional().nullable(),
});

async function checkRule(tx: Tx, r: z.output<typeof ruleInput>) {
  if (!r.assigneeIds.length && !r.teamId)
    throw new ValidationError("Pick people or a team to assign to.", {
      assigneeIds: ["Pick at least one person or a team."],
    });
  if (!(await assertRoutable(tx, r.assigneeIds)))
    throw new ValidationError("Some people can't take leads.", { assigneeIds: ["Pick again."] });
  if (r.teamId) {
    const t = await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, r.teamId)).limit(1);
    if (!t[0]) throw new NotFoundError();
  }
  const ids = [...new Set(r.match.projectIds)];
  if (ids.length) {
    const p = await tx.select({ id: projects.id }).from(projects).where(inArray(projects.id, ids));
    if (p.length !== ids.length) throw new NotFoundError();
  }
  const sids = [...new Set(r.match.sourceIds)];
  if (sids.length) {
    const s = await tx
      .select({ id: inboundSources.id })
      .from(inboundSources)
      .where(inArray(inboundSources.id, sids));
    if (s.length !== sids.length) throw new NotFoundError();
  }
}

const ruleAudit = (r: z.output<typeof ruleInput>) => ({
  name: r.name,
  active: r.active,
  match: r.match,
  strategy: r.strategy,
  assigneeIds: r.assigneeIds,
  teamId: r.teamId ?? null,
});

export const createRule = defineAction({
  name: "routing.createRule",
  auth: "tenant",
  permission: "settings.manage",
  input: ruleInput,
  probe: (b) => ({
    name: "Probe rule",
    match: { projectIds: [b.projectId], sourceIds: [b.sourceId] },
    assigneeIds: [b.agentUserId],
    teamId: b.teamId,
  }),
  handler: async ({ tx, ctx, input, actor }) => {
    await checkRule(tx, input);
    const n = await tx.select({ n: sql<number>`count(*)::int` }).from(routingRules);
    if ((n[0]?.n ?? 0) >= 50) throw new ValidationError("A firm can have up to 50 rules.");
    const id = uuidv7();
    await tx.insert(routingRules).values({
      id,
      tenantId: ctx.tenantId,
      ...input,
      teamId: input.teamId ?? null,
      position: n[0]?.n ?? 0,
      createdBy: ctx.userId,
    });
    await record(tx, actor, {
      action: "routing.rule.create",
      entityType: "routing_rule",
      entityId: id,
      after: ruleAudit(input),
    });
    return { id };
  },
});

async function ruleById(tx: Tx, id: string) {
  const r = (await tx.select().from(routingRules).where(eq(routingRules.id, id)).limit(1))[0];
  if (!r) throw new NotFoundError();
  return r;
}

export const updateRule = defineAction({
  name: "routing.updateRule",
  auth: "tenant",
  permission: "settings.manage",
  input: ruleInput.extend({ ruleId: z.uuid() }),
  probe: (b) => ({ ruleId: b.ruleId, name: "Probe", match: {}, assigneeIds: [b.agentUserId] }),
  handler: async ({ tx, input, actor }) => {
    const { ruleId, ...rule } = input;
    const before = await ruleById(tx, ruleId);
    await checkRule(tx, rule);
    await tx
      .update(routingRules)
      .set({ ...rule, teamId: rule.teamId ?? null })
      .where(eq(routingRules.id, ruleId));
    await record(tx, actor, {
      action: "routing.rule.update",
      entityType: "routing_rule",
      entityId: ruleId,
      ...diff(
        ruleAudit({
          ...before,
          match: {
            channels: [],
            sources: [],
            sourceIds: [],
            projectIds: [],
            localities: [],
            ...before.match,
          },
        }),
        ruleAudit(rule),
      ),
    });
    return { ok: true };
  },
});

async function renumber(tx: Tx, ids: string[]) {
  for (let i = 0; i < ids.length; i++)
    await tx.update(routingRules).set({ position: i }).where(eq(routingRules.id, ids[i]!));
}

export const moveRule = defineAction({
  name: "routing.moveRule",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ ruleId: z.uuid(), direction: z.enum(["up", "down"]) }),
  probe: (b) => ({ ruleId: b.ruleId, direction: "up" }),
  handler: async ({ tx, input, actor }) => {
    await ruleById(tx, input.ruleId);
    const ids = (
      await tx
        .select({ id: routingRules.id })
        .from(routingRules)
        .orderBy(asc(routingRules.position))
    ).map((r) => r.id);
    const i = ids.indexOf(input.ruleId);
    const j = input.direction === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= ids.length) return { ok: true };
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    await renumber(tx, ids);
    await record(tx, actor, {
      action: "routing.rule.move",
      entityType: "routing_rule",
      entityId: input.ruleId,
      after: { position: j },
    });
    return { ok: true };
  },
});

export const deleteRule = defineAction({
  name: "routing.deleteRule",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ ruleId: z.uuid() }),
  probe: (b) => ({ ruleId: b.ruleId }),
  handler: async ({ tx, input, actor }) => {
    const r = await ruleById(tx, input.ruleId);
    await tx.delete(routingRules).where(eq(routingRules.id, r.id));
    const ids = (
      await tx
        .select({ id: routingRules.id })
        .from(routingRules)
        .orderBy(asc(routingRules.position))
    ).map((x) => x.id);
    await renumber(tx, ids);
    await record(tx, actor, {
      action: "routing.rule.delete",
      entityType: "routing_rule",
      entityId: r.id,
      before: { name: r.name, match: r.match, assigneeIds: r.assigneeIds },
    });
    return { ok: true };
  },
});

const hhmm = z.string().transform((v, c) => {
  const m = hhmmToMinute(v);
  if (m === null) {
    c.addIssue({ code: "custom", message: "Use a time like 09:30." });
    return z.NEVER;
  }
  return m;
});

export const updateRoutingSettings = defineAction({
  name: "routing.updateSettings",
  auth: "tenant",
  permission: "settings.manage",
  input: z
    .object({
      stickyOwner: z.boolean(),
      fallbackOwnerId: z.uuid().optional().nullable(),
      firstResponseMinutes: z.number().int().min(1).max(1440),
      workdayStart: hhmm,
      workdayEnd: hhmm,
    })
    .refine((v) => v.workdayEnd > v.workdayStart, {
      message: "The workday must end after it starts.",
      path: ["workdayEnd"],
    }),
  probe: (b) => ({
    stickyOwner: true,
    fallbackOwnerId: b.agentUserId,
    firstResponseMinutes: 15,
    workdayStart: "09:00",
    workdayEnd: "21:00",
  }),
  handler: async ({ tx, ctx, input, actor }) => {
    if (input.fallbackOwnerId && !(await assertRoutable(tx, [input.fallbackOwnerId])))
      throw new NotFoundError();
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    if (!s) throw new NotFoundError();
    const next = {
      routingStickyOwner: input.stickyOwner,
      routingFallbackOwnerId: input.fallbackOwnerId ?? null,
      firstResponseMinutes: input.firstResponseMinutes,
      workdayStartMinute: input.workdayStart,
      workdayEndMinute: input.workdayEnd,
    };
    await tx.update(tenantSettings).set(next).where(eq(tenantSettings.tenantId, ctx.tenantId));
    await record(tx, actor, {
      action: "settings.update",
      entityType: "tenant_settings",
      entityId: ctx.tenantId,
      ...diff(
        {
          routingStickyOwner: s.routingStickyOwner,
          routingFallbackOwnerId: s.routingFallbackOwnerId,
          firstResponseMinutes: s.firstResponseMinutes,
          workdayStartMinute: s.workdayStartMinute,
          workdayEndMinute: s.workdayEndMinute,
        },
        next,
      ),
    });
    return { ok: true };
  },
});

// ---- Notifications ------------------------------------------------------------------------------

export const markNotificationsRead = defineAction({
  name: "notifications.markRead",
  // Reading notifications changes no firm data.
  allowWhenReadOnly: true,
  auth: "tenant",
  permission: "app.access",
  input: z.object({ ids: z.array(z.uuid()).max(200).optional() }),
  probe: (b) => ({ ids: [b.notificationId] }),
  handler: async ({ tx, ctx, input }) => {
    // Only your own notifications; marking read is not a business change, so it is not audited.
    await tx
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.userId, ctx.userId),
          isNull(notifications.readAt),
          input.ids ? inArray(notifications.id, input.ids) : undefined,
        ),
      );
    return { ok: true };
  },
});

// ---- Hosted enquiry form ------------------------------------------------------------------------

export const submitPublicForm = defineAction({
  name: "forms.submit",
  auth: "public",
  input: z.object({
    token: z.string().min(10).max(120),
    name: z.string().trim().min(2, "Enter your name.").max(120).pipe(noAadhaar),
    phone: z.string().trim().min(8, "Enter your mobile number.").max(24),
    email: z.string().trim().max(200).optional().nullable(),
    budget: z.string().trim().max(40).optional().nullable(),
    message: freeText(1000).optional().nullable(),
    consentContact: z.literal(true, { message: "Please agree so we can contact you." }),
    consentWhatsapp: z.boolean().default(false),
    consentMarketing: z.boolean().default(false),
    website: z.string().max(200).optional(),
  }),
  probe: null,
  probeExemptReason:
    "Public enquiry form. The tenant comes only from the server-verified source token; the payload is stored encrypted and processed inside that tenant.",
  rateLimit: { limit: 10, windowSeconds: 600, by: "ip" },
  handler: async ({ input, meta }) => {
    const source = await resolveSource(input.token);
    if (!source || source.channel !== "web_form") throw new NotFoundError();
    if (input.website) return { ok: true };
    const r = await receiveInbound(
      source,
      {
        body: {
          name: input.name,
          phone: input.phone,
          email: input.email,
          budget: input.budget,
          message: input.message,
          consent_whatsapp: input.consentWhatsapp,
          consent_marketing: input.consentMarketing,
        },
      },
      null,
      meta.requestId,
    );
    await scheduleInbound(source.tenantId, r.id);
    return { ok: true };
  },
});
