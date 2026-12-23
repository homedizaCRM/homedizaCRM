import "server-only";
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { decryptField, decryptOptional } from "@/server/crypto";
import {
  calls,
  contacts,
  leads,
  memberships,
  messageTemplates,
  messages,
  pipelineStages,
  projects,
  smartLists,
  tasks,
  tenantSettings,
  users,
} from "@/server/db/schema";
import {
  callingMode,
  hasWhatsappConsent,
  MEMBER_PHONE,
  openTasks,
  TEL_HOOK,
  visitsBetween,
  WA_HOOK,
} from "@/server/domain/followups";
import { getVisibleLead, leadVisible } from "@/server/domain/leads";
import { membersWith } from "@/server/domain/routing";
import { env } from "@/server/env";
import { pickSender } from "@/server/integrations/whatsapp";
import { defineQuery } from "@/server/ops/define";
import type { Tx } from "@/server/db/client";
import type { TenantContext } from "@/server/context";
import { can, type PolicySubject } from "@/server/policy";
import { failReason } from "@/lib/followup-options";
import { istDayStart } from "@/lib/ist";
import { maskPhone } from "@/lib/phone";

async function nameMap(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** People a task or visit on this lead can go to; the same rule the actions enforce. */
async function assigneeOptions(tx: Tx, ctx: PolicySubject, ownerId: string | null) {
  const ids = new Set<string>([ctx.userId]);
  if (ownerId) ids.add(ownerId);
  if (can(ctx, "lead.reassign")) for (const u of await membersWith(tx, "lead.update")) ids.add(u);
  const names = await nameMap(tx, [...ids]);
  return [...ids]
    .map((userId) => ({ userId, name: names.get(userId) ?? "—" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function templateOptions(tx: Tx) {
  return tx
    .select({
      id: messageTemplates.id,
      label: messageTemplates.label,
      name: messageTemplates.name,
      language: messageTemplates.language,
      category: messageTemplates.category,
      body: messageTemplates.body,
      variables: messageTemplates.variables,
    })
    .from(messageTemplates)
    .where(eq(messageTemplates.active, true))
    .orderBy(asc(messageTemplates.label));
}

export async function whatsappMode(tx: Tx): Promise<"cloud" | "test" | "off"> {
  const s = (await tx.select().from(tenantSettings).limit(1))[0];
  if (s?.waPhoneNumberId && s.waTokenEnc) return "cloud";
  return pickSender(null).kind === "fake" ? "test" : "off";
}

export async function hasCallPhone(tx: Tx, userId: string) {
  const r = await tx
    .select({ phoneEnc: memberships.phoneEnc })
    .from(memberships)
    .where(eq(memberships.userId, userId));
  return Boolean(r[0]?.phoneEnc);
}

// ---- Lead: tasks, visits, messages, calls ----------------------------------------------------------

export const leadFollowups = defineQuery({
  name: "followups.forLead",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: ({ tx, ctx, input }) => followupsFor(tx, ctx, input.leadId),
});
export type LeadFollowups = Awaited<ReturnType<typeof followupsFor>>;

/** What the share dialog needs for a lead already checked to be in scope: templates and WhatsApp. */
export async function shareOptionsFor(tx: Tx, ctx: TenantContext, contactId: string) {
  const contact = (await tx.select().from(contacts).where(eq(contacts.id, contactId)))[0];
  return {
    templates: can(ctx, "lead.update") ? await templateOptions(tx) : [],
    whatsapp: {
      mode: await whatsappMode(tx),
      consent: contact ? await hasWhatsappConsent(tx, contact.id) : false,
      hasPhone: Boolean(contact?.phoneEnc) && !contact?.anonymizedAt,
    },
  };
}

/** Tasks, visits, messages and calls for one lead in the caller's scope (not found otherwise). */
export async function followupsFor(tx: Tx, ctx: TenantContext, leadId: string) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const open = await openTasks(tx, ctx, { leadId: lead.id }, 20);
  const done = await tx
    .select({ id: tasks.id, title: tasks.title, doneAt: tasks.doneAt, kind: tasks.kind })
    .from(tasks)
    .where(and(eq(tasks.leadId, lead.id), sql`${tasks.doneAt} IS NOT NULL`))
    .orderBy(desc(tasks.doneAt))
    .limit(5);
  const visits = can(ctx, "visit.read")
    ? await visitsBetween(tx, ctx, new Date(0), new Date("2100-01-01"), { leadId: lead.id }, 20)
    : [];
  const msgs = await tx
    .select({
      id: messages.id,
      templateName: messages.templateName,
      direction: messages.direction,
      status: messages.status,
      error: messages.error,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(eq(messages.leadId, lead.id))
    .orderBy(desc(messages.createdAt))
    .limit(50);
  const callRows = await tx
    .select({
      id: calls.id,
      status: calls.status,
      outcome: calls.outcome,
      durationSeconds: calls.durationSeconds,
      userId: calls.userId,
    })
    .from(calls)
    .where(eq(calls.leadId, lead.id))
    .orderBy(desc(calls.startedAt))
    .limit(50);
  const contact = (await tx.select().from(contacts).where(eq(contacts.id, lead.contactId)))[0]!;
  return {
    openTasks: open,
    doneTasks: done,
    visits,
    messages: msgs,
    calls: callRows,
    /** Calls this user started that still need an outcome. */
    pendingCall:
      callRows.find((c) => c.userId === ctx.userId && !c.outcome && c.status !== "failed")?.id ??
      null,
    templates: can(ctx, "lead.update") ? await templateOptions(tx) : [],
    assignees: await assigneeOptions(tx, ctx, lead.ownerId),
    projects: can(ctx, "inventory.read")
      ? await tx
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .orderBy(asc(projects.name))
      : [],
    whatsapp: {
      mode: await whatsappMode(tx),
      consent: await hasWhatsappConsent(tx, contact.id),
      hasPhone: Boolean(contact.phoneEnc) && !contact.anonymizedAt,
    },
    calling: {
      mode: await callingMode(tx, ctx.tenantId),
      myPhone: await hasCallPhone(tx, ctx.userId),
    },
    can: {
      tasks: can(ctx, "task.manage"),
      visits: can(ctx, "visit.manage"),
      work: can(ctx, "lead.update"),
    },
  };
}

// ---- My day -----------------------------------------------------------------------------------------

export const myDay = defineQuery({
  name: "followups.myDay",
  auth: "tenant",
  permission: "app.access",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const now = new Date();
    const today = istDayStart(now);
    const tomorrow = istDayStart(now, 1);
    const canLeads = can(ctx, "lead.read");
    const mine = canLeads
      ? await openTasks(tx, ctx, { assigneeId: ctx.userId, before: tomorrow }, 100)
      : [];
    const visits = can(ctx, "visit.read")
      ? await visitsBetween(tx, ctx, today, tomorrow, { agentId: ctx.userId })
      : [];
    const upcoming = can(ctx, "visit.read")
      ? await visitsBetween(
          tx,
          ctx,
          tomorrow,
          istDayStart(now, 8),
          {
            agentId: ctx.userId,
            open: true,
          },
          10,
        )
      : [];
    const waiting = canLeads
      ? await tx
          .select({
            id: leads.id,
            name: contacts.name,
            firstResponseDueAt: leads.firstResponseDueAt,
            source: leads.source,
          })
          .from(leads)
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
          .where(
            and(
              leadVisible(ctx),
              eq(leads.ownerId, ctx.userId),
              eq(pipelineStages.category, "open"),
              isNull(leads.firstRespondedAt),
              sql`${leads.firstResponseDueAt} IS NOT NULL`,
            ),
          )
          .orderBy(asc(leads.firstResponseDueAt))
          .limit(10)
      : [];
    const newToday = canLeads
      ? ((
          await tx
            .select({ n: count() })
            .from(leads)
            .where(and(leadVisible(ctx), gte(leads.createdAt, today)))
        )[0]?.n ?? 0)
      : 0;
    const callsToday =
      (
        await tx
          .select({ n: count() })
          .from(calls)
          .where(and(eq(calls.userId, ctx.userId), gte(calls.startedAt, today)))
      )[0]?.n ?? 0;
    // M14: WhatsApp messages that failed in the last 7 days, for leads this user can see (an agent
    // sees their own leads, a manager their team's). Retrying moves them out of this list.
    const failed = canLeads
      ? await tx
          .select({
            id: messages.id,
            leadId: leads.id,
            name: contacts.name,
            templateName: sql<string>`coalesce(${messageTemplates.label}, ${messages.templateName})`,
            error: messages.error,
            failedAt: messages.failedAt,
          })
          .from(messages)
          .innerJoin(leads, eq(leads.id, messages.leadId))
          .leftJoin(messageTemplates, eq(messageTemplates.id, messages.templateId))
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .where(
            and(
              leadVisible(ctx),
              eq(messages.status, "failed"),
              gte(messages.failedAt, istDayStart(now, -7)),
            ),
          )
          .orderBy(desc(messages.failedAt))
          .limit(10)
      : [];
    return {
      failed: failed.map(({ error, ...f }) => ({ ...f, reason: failReason(error) })),
      overdue: mine.filter((t) => t.dueAt < today),
      today: mine.filter((t) => t.dueAt >= today),
      visits,
      upcoming,
      waiting,
      kpi: {
        newToday,
        tasksDue: mine.length,
        overdue: mine.filter((t) => t.dueAt < now).length,
        visitsToday: visits.length,
        callsToday,
      },
      can: {
        tasks: can(ctx, "task.manage"),
        visits: can(ctx, "visit.manage"),
        retry: can(ctx, "lead.update"),
      },
    };
  },
});
export type MyDay = Awaited<ReturnType<typeof myDay.run>>;

// ---- Visits page ------------------------------------------------------------------------------------

export const listVisits = defineQuery({
  name: "visits.list",
  auth: "tenant",
  permission: "visit.read",
  input: z.object({
    range: z.enum(["today", "week", "past"]).default("week"),
    agentId: z.union([z.uuid(), z.literal("me")]).optional(),
  }),
  probe: (b) => ({ agentId: b.ownerUserId }),
  handler: async ({ tx, ctx, input }) => {
    const now = new Date();
    const [from, to] =
      input.range === "today"
        ? [istDayStart(now), istDayStart(now, 1)]
        : input.range === "week"
          ? [istDayStart(now), istDayStart(now, 8)]
          : [istDayStart(now, -30), istDayStart(now, 1)];
    const agentId = input.agentId === "me" ? ctx.userId : input.agentId;
    const rows = await visitsBetween(tx, ctx, from, to, { agentId }, 300);
    const ordered = input.range === "past" ? [...rows].reverse() : rows;
    const agentIds =
      can(ctx, "lead.read.team") || can(ctx, "lead.read.all")
        ? [...new Set(await membersWith(tx, "visit.manage"))]
        : [];
    const names = await nameMap(tx, agentIds);
    return {
      visits: ordered,
      agents: agentIds
        .map((userId) => ({ userId, name: names.get(userId) ?? "—" }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      counts: {
        pickups: rows.filter(
          (v) => v.pickup && (v.status === "scheduled" || v.status === "confirmed"),
        ).length,
        done: rows.filter((v) => v.status === "done").length,
        open: rows.filter((v) => v.status === "scheduled" || v.status === "confirmed").length,
      },
      /** M31: today's visits as they happen, for the live board. */
      live: {
        planned: rows.filter(
          (v) => (v.status === "scheduled" || v.status === "confirmed") && !v.stage,
        ).length,
        on_the_way: rows.filter((v) => v.stage === "on_the_way").length,
        at_site: rows.filter((v) => v.stage === "at_site").length,
        done: rows.filter((v) => v.status === "done").length,
        no_show: rows.filter((v) => v.status === "no_show").length,
        ratings: rows.flatMap((v) => (v.buyerRating ? [v.buyerRating] : [])),
      },
      can: { manage: can(ctx, "visit.manage") },
    };
  },
});
export type VisitList = Awaited<ReturnType<typeof listVisits.run>>;

// ---- Settings: WhatsApp and calling -----------------------------------------------------------------

export const integrationSettings = defineQuery({
  name: "integrations.get",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    const manage = can(ctx, "settings.manage");
    const hookUrl = async (kind: "wa" | "tel", enc: string | null | undefined) =>
      manage && enc
        ? new URL(
            `/api/hooks/${kind}/${await decryptField(tx, ctx.tenantId, kind === "wa" ? WA_HOOK : TEL_HOOK, enc)}`,
            env().APP_URL,
          ).toString()
        : null;
    const waHook = await hookUrl("wa", s?.waHookTokenEnc);
    const templates = await tx.select().from(messageTemplates).orderBy(asc(messageTemplates.label));
    const sent30 = await tx
      .select({ status: messages.status, n: count() })
      .from(messages)
      .where(gte(messages.createdAt, new Date(Date.now() - 30 * 86_400_000)))
      .groupBy(messages.status);
    return {
      whatsapp: {
        mode: await whatsappMode(tx),
        phoneNumberId: s?.waPhoneNumberId ?? "",
        tokenSet: Boolean(s?.waTokenEnc),
        appSecretSet: Boolean(s?.waAppSecretEnc),
        hookUrl: waHook,
        verifyToken: waHook ? (waHook.split("/").pop()?.split(".")[1] ?? null) : null,
        sent30: Object.fromEntries(sent30.map((r) => [r.status, r.n])) as Record<string, number>,
      },
      telephony: {
        mode: await callingMode(tx, ctx.tenantId),
        provider: (s?.telProvider ?? "none") as "none" | "exotel",
        accountSid: s?.telAccountSid ?? "",
        subdomain: s?.telSubdomain ?? "api.exotel.com",
        callerId: s?.telCallerId ?? "",
        keySet: Boolean(s?.telApiKeyEnc && s?.telApiTokenEnc),
        hookUrl: await hookUrl("tel", s?.telHookTokenEnc),
      },
      templates: templates.map((t) => ({
        id: t.id,
        name: t.name,
        label: t.label,
        language: t.language,
        category: t.category,
        body: t.body,
        variables: t.variables,
        active: t.active,
      })),
      myPhone: await hasCallPhone(tx, ctx.userId),
      can: { manage },
    };
  },
});
export type IntegrationSettings = Awaited<ReturnType<typeof integrationSettings.run>>;

// ---- Smart lists ------------------------------------------------------------------------------------

export async function smartListsFor(tx: Tx, ctx: PolicySubject) {
  return tx
    .select({
      id: smartLists.id,
      name: smartLists.name,
      filters: smartLists.filters,
      shared: sql<boolean>`${smartLists.userId} IS NULL`,
    })
    .from(smartLists)
    .where(or(eq(smartLists.userId, ctx.userId), isNull(smartLists.userId)))
    .orderBy(asc(smartLists.position), asc(smartLists.createdAt));
}

export const listSmartLists = defineQuery({
  name: "smartLists.list",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => ({
    lists: await smartListsFor(tx, ctx),
    canShare: can(ctx, "settings.manage"),
  }),
});

/** Overdue open tasks per lead, for list badges. Lead scope is applied by the caller's lead ids. */
export async function overdueByLead(tx: Tx, leadIds: string[]) {
  if (!leadIds.length) return new Map<string, number>();
  const rows = await tx
    .select({ leadId: tasks.leadId, n: count() })
    .from(tasks)
    .where(and(inArray(tasks.leadId, leadIds), isNull(tasks.doneAt), lt(tasks.dueAt, new Date())))
    .groupBy(tasks.leadId);
  return new Map(rows.map((r) => [r.leadId, r.n]));
}

/** Your own calling number, masked, for Settings → Security. */
export const myCallPhone = defineQuery({
  name: "followups.myPhone",
  auth: "tenant",
  permission: "app.access",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const r = await tx
      .select({ phoneEnc: memberships.phoneEnc })
      .from(memberships)
      .where(eq(memberships.userId, ctx.userId));
    const phone = await decryptOptional(tx, ctx.tenantId, MEMBER_PHONE, r[0]?.phoneEnc ?? null);
    return { masked: phone ? maskPhone(phone) : null };
  },
});
