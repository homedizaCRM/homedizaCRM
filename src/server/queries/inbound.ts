import "server-only";
import { MESSAGE_FAIL_REASONS } from "@/lib/followup-options";
import { and, asc, count, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { isUuid } from "@/lib/uuid";
import { decryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import {
  contacts,
  inboundLeads,
  inboundSources,
  leads,
  memberships,
  notifications,
  projects,
  routingRules,
  teams,
  tenantSettings,
  tenants,
  users,
} from "@/server/db/schema";
import { maybeSweepSla, resolveSource, SOURCE_TOKEN } from "@/server/domain/inbound";
import { maybeRunWorkflows } from "@/server/domain/workflows";
import { leadVisible } from "@/server/domain/leads";
import { routableMembers } from "@/server/domain/routing";
import { env } from "@/server/env";
import { defineQuery } from "@/server/ops/define";
import type { TenantContext } from "@/server/context";
import type { Tx } from "@/server/db/client";
import { can } from "@/server/policy";
import { INBOUND_STATUSES } from "@/lib/lead-options";
import { minuteToHHMM } from "@/lib/sla";

const intakeUrl = (token: string) => new URL(`/api/in/${token}`, env().APP_URL).toString();
const formUrl = (token: string) => new URL(`/f/${token}`, env().APP_URL).toString();

export const listSources = defineQuery({
  name: "inbound.sources",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const canManage = can(ctx, "settings.manage");
    const rows = await tx
      .select({
        id: inboundSources.id,
        channel: inboundSources.channel,
        name: inboundSources.name,
        tokenEnc: inboundSources.tokenEnc,
        leadSource: inboundSources.leadSource,
        subSource: inboundSources.subSource,
        projectId: inboundSources.projectId,
        projectName: projects.name,
        form: inboundSources.form,
        active: inboundSources.active,
        lastReceivedAt: inboundSources.lastReceivedAt,
        metaReady: sql<boolean>`${inboundSources.appSecretEnc} IS NOT NULL AND ${inboundSources.pageTokenEnc} IS NOT NULL`,
      })
      .from(inboundSources)
      .leftJoin(projects, eq(projects.id, inboundSources.projectId))
      .orderBy(asc(inboundSources.createdAt));
    const since = new Date(Date.now() - 30 * 86_400_000);
    const counts = await tx
      .select({ sourceId: inboundLeads.sourceId, status: inboundLeads.status, n: count() })
      .from(inboundLeads)
      .where(gte(inboundLeads.receivedAt, since))
      .groupBy(inboundLeads.sourceId, inboundLeads.status);
    const sources = [];
    for (const r of rows) {
      // Only people who manage settings see the secret URLs.
      const token = canManage
        ? await decryptField(tx, ctx.tenantId, SOURCE_TOKEN, r.tokenEnc)
        : null;
      const c = counts.filter((x) => x.sourceId === r.id);
      sources.push({
        id: r.id,
        channel: r.channel,
        name: r.name,
        leadSource: r.leadSource,
        subSource: r.subSource,
        projectId: r.projectId,
        projectName: r.projectName,
        form: r.form,
        active: r.active,
        lastReceivedAt: r.lastReceivedAt,
        metaReady: r.metaReady,
        url: token ? intakeUrl(token) : null,
        formUrl: token && r.channel === "web_form" ? formUrl(token) : null,
        verifyToken: token && r.channel === "meta" ? token.split(".")[1]! : null,
        googleKey: token && r.channel === "google_ads" ? token.split(".")[1]! : null,
        last30: {
          total: c.reduce((a, b) => a + b.n, 0),
          created: c.find((x) => x.status === "created")?.n ?? 0,
          problems: c
            .filter((x) => x.status === "invalid" || x.status === "failed")
            .reduce((a, b) => a + b.n, 0),
        },
      });
    }
    const projectOptions = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .orderBy(asc(projects.name));
    return { sources, projects: projectOptions, canManage };
  },
});

export const inboundLog = defineQuery({
  name: "inbound.log",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({
    sourceId: z.uuid().optional(),
    status: z.enum(INBOUND_STATUSES).optional(),
  }),
  probe: (b) => ({ sourceId: b.sourceId }),
  handler: async ({ tx, ctx, input }) => {
    const rows = await tx
      .select({
        id: inboundLeads.id,
        channel: inboundLeads.channel,
        status: inboundLeads.status,
        error: inboundLeads.error,
        receivedAt: inboundLeads.receivedAt,
        attempts: inboundLeads.attempts,
        sourceName: inboundSources.name,
        leadId: inboundLeads.leadId,
      })
      .from(inboundLeads)
      .innerJoin(inboundSources, eq(inboundSources.id, inboundLeads.sourceId))
      .where(
        and(
          input.sourceId ? eq(inboundLeads.sourceId, input.sourceId) : undefined,
          input.status ? eq(inboundLeads.status, input.status) : undefined,
        ),
      )
      .orderBy(desc(inboundLeads.receivedAt))
      .limit(100);
    // A lead name is shown only when the reader may see that lead.
    const ids = rows.map((r) => r.leadId).filter((x): x is string => !!x);
    const names = new Map<string, string>();
    if (ids.length) {
      const visible = await tx
        .select({ id: leads.id, name: contacts.name })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .where(
          and(
            sql`${leads.id} IN (${sql.join(
              ids.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})`,
            leadVisible(ctx),
          ),
        );
      for (const v of visible) names.set(v.id, v.name);
    }
    return {
      rows: rows.map((r) => ({
        ...r,
        leadName: r.leadId ? (names.get(r.leadId) ?? null) : null,
        leadId: r.leadId && names.has(r.leadId) ? r.leadId : null,
      })),
      canManage: can(ctx, "settings.manage"),
    };
  },
});

export const getRouting = defineQuery({
  name: "routing.get",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const rules = await tx.select().from(routingRules).orderBy(asc(routingRules.position));
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    const routable = new Set(await routableMembers(tx));
    const members = (
      await tx
        .select({ userId: memberships.userId, name: users.name, role: memberships.role })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.status, "active"))
        .orderBy(asc(users.name))
    ).filter((m) => routable.has(m.userId));
    return {
      rules: rules.map((r) => ({
        id: r.id,
        name: r.name,
        active: r.active,
        match: {
          channels: r.match.channels ?? [],
          sources: r.match.sources ?? [],
          sourceIds: r.match.sourceIds ?? [],
          projectIds: r.match.projectIds ?? [],
          localities: r.match.localities ?? [],
        },
        strategy: r.strategy,
        assigneeIds: r.assigneeIds,
        teamId: r.teamId,
      })),
      settings: {
        stickyOwner: s?.routingStickyOwner ?? true,
        fallbackOwnerId: s?.routingFallbackOwnerId ?? null,
        firstResponseMinutes: s?.firstResponseMinutes ?? 15,
        workdayStart: minuteToHHMM(s?.workdayStartMinute ?? 540),
        workdayEnd: minuteToHHMM(s?.workdayEndMinute ?? 1260),
      },
      members,
      teams: await tx
        .select({ id: teams.id, name: teams.name })
        .from(teams)
        .orderBy(asc(teams.name)),
      projects: await tx
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .orderBy(asc(projects.name)),
      sources: await tx
        .select({
          id: inboundSources.id,
          name: inboundSources.name,
          channel: inboundSources.channel,
        })
        .from(inboundSources)
        .orderBy(asc(inboundSources.name)),
      canManage: can(ctx, "settings.manage"),
    };
  },
});

/** The bell: your latest notifications. A lead's name shows only if the lead is in your scope. */
export async function notificationsFor(tx: Tx, ctx: TenantContext) {
  await maybeSweepSla(ctx.tenantId);
  await maybeRunWorkflows(ctx.tenantId);
  const rows = await tx
    .select({
      id: notifications.id,
      kind: notifications.kind,
      leadId: notifications.leadId,
      data: notifications.data,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(eq(notifications.userId, ctx.userId))
    .orderBy(desc(notifications.createdAt))
    .limit(30);
  const unread = await tx
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, ctx.userId), isNull(notifications.readAt)));
  const ids = rows.map((r) => r.leadId).filter((x): x is string => !!x);
  const names = new Map<string, string>();
  if (ids.length) {
    const visible = await tx
      .select({ id: leads.id, name: contacts.name })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(
        and(
          sql`${leads.id} IN (${sql.join(
            ids.map((i) => sql`${i}::uuid`),
            sql`, `,
          )})`,
          leadVisible(ctx),
        ),
      );
    for (const v of visible) names.set(v.id, v.name);
  }
  return {
    unread: unread[0]?.n ?? 0,
    items: rows
      .filter((r) => !r.leadId || names.has(r.leadId))
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        leadId: r.leadId,
        leadName: r.leadId ? names.get(r.leadId)! : null,
        channel: typeof r.data.channel === "string" ? r.data.channel : null,
        /** Where the item opens: a booking or invoice when it names one, else the lead. */
        href:
          r.kind === "billing"
            ? "/settings/billing"
            : r.kind === "handover"
              ? "/leads?ownerId=me"
              : r.kind === "wa_message" && r.leadId
                ? `/inbox/${r.leadId}`
                : r.kind === "partner_payout"
                  ? "/today"
                  : typeof r.data.mandateId === "string" && isUuid(r.data.mandateId)
                    ? `/inventory/mandates/${r.data.mandateId}`
                    : typeof r.data.projectId === "string" && isUuid(r.data.projectId)
                      ? `/inventory/projects/${r.data.projectId}?tab=partners`
                      : typeof r.data.leaseId === "string"
                        ? "/inventory?tab=leases"
                        : typeof r.data.bookingId === "string"
                          ? `/bookings/${r.data.bookingId}`
                          : typeof r.data.invoiceId === "string"
                            ? `/bookings/invoices/${r.data.invoiceId}`
                            : r.leadId
                              ? `/leads/${r.leadId}`
                              : "/leads",
        detail: typeof r.data.detail === "string" ? r.data.detail : null,
        /** M14: why a message failed, as a reason key (the bell words it). */
        reason:
          r.kind === "message_failed" && typeof r.data.reason === "string"
            ? (MESSAGE_FAIL_REASONS.find((x) => x === r.data.reason) ?? "other")
            : null,
        read: Boolean(r.readAt),
        createdAt: r.createdAt,
      })),
  };
}

export const listNotifications = defineQuery({
  name: "notifications.list",
  auth: "tenant",
  permission: "app.access",
  input: z.object({}),
  probe: () => ({}),
  handler: ({ tx, ctx }) => notificationsFor(tx, ctx),
});

/** The hosted enquiry form. Public: the tenant comes only from the verified token. */
export const getPublicForm = defineQuery({
  name: "forms.get",
  auth: "public",
  input: z.object({ token: z.string().min(10).max(120) }),
  probe: null,
  probeExemptReason:
    "Public form page. The tenant comes only from the server-verified source token; returns no PII (firm name, project name, form labels).",
  rateLimit: { limit: 60, windowSeconds: 60, by: "ip" },
  handler: async ({ input }) => {
    const source = await resolveSource(input.token);
    if (!source || source.channel !== "web_form" || !source.form) return null;
    return withTenant({ tenantId: source.tenantId }, async (tx) => {
      const firm = (await tx.select({ name: tenants.name }).from(tenants).limit(1))[0];
      const project = source.projectId
        ? (
            await tx
              .select({ name: projects.name })
              .from(projects)
              .where(eq(projects.id, source.projectId))
              .limit(1)
          )[0]
        : undefined;
      return { firmName: firm?.name ?? "", projectName: project?.name ?? null, form: source.form! };
    });
  },
});
