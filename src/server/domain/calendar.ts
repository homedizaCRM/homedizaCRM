import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptField, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import { icsCalendar, type IcsEvent } from "@/server/calendar/ics";
import {
  calendarFeeds,
  contacts,
  leads,
  memberships,
  projects,
  siteVisits,
  tasks,
  tenantSettings,
  tenants,
} from "@/server/db/schema";
import { ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import {
  CALENDAR_AHEAD_DAYS,
  CALENDAR_DETAILS,
  CALENDAR_PAST_DAYS,
  TASK_MINUTES,
  VISIT_ALARM_MINUTES,
  type CalendarDetails,
} from "@/lib/calendar";
import { formatTime } from "@/lib/format";
import type { TaskKind, VisitStatus } from "@/lib/followup-options";
import { uuidv7 } from "@/lib/uuid";
import { leadVisible } from "./leads";
import { memberSubjects } from "./digest";
import { shareTokenTenant } from "./matching";

/**
 * M33 calendar sync: one private calendar link per member. Calendar apps (Google, Outlook, iPhone)
 * fetch it every so often; it carries the member's own site visits and open follow-ups, with no
 * phone numbers or addresses. With "private" details it also leaves out buyer names and task titles.
 */

export const CALENDAR_TOKEN = { table: "calendar_feeds", column: "token" } as const;
const tokenHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `calendar:${token}`);
export const calendarUrl = (appUrl: string, token: string) =>
  new URL(`/api/calendar/${token}`, appUrl).toString();

const DAY = 86_400_000;
type Subject = PolicySubject & { tenantId: string };

export async function calendarLinksAllowed(tx: Tx) {
  const [s] = await tx.select({ on: tenantSettings.calendarEnabled }).from(tenantSettings).limit(1);
  return s?.on ?? true;
}

async function liveFeedOf(tx: Tx, userId: string) {
  const [f] = await tx
    .select()
    .from(calendarFeeds)
    .where(and(eq(calendarFeeds.userId, userId), isNull(calendarFeeds.revokedAt)))
    .limit(1);
  return f ?? null;
}

export const calendarOptionsInput = z.object({
  includeTasks: z.boolean(),
  details: z.enum(CALENDAR_DETAILS),
});

/** Make the member's link (or a fresh one, which stops the old link). */
export async function makeCalendarLink(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  appUrl: string,
  now = new Date(),
) {
  if (!(await calendarLinksAllowed(tx)))
    throw new ValidationError("Your firm has switched calendar links off.");
  const old = await liveFeedOf(tx, ctx.userId);
  if (old)
    await tx.update(calendarFeeds).set({ revokedAt: now }).where(eq(calendarFeeds.id, old.id));
  const token = `${ctx.tenantId}.${randomBytes(24).toString("base64url")}`;
  const id = uuidv7();
  await tx.insert(calendarFeeds).values({
    id,
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    tokenHash: tokenHash(ctx.tenantId, token),
    tokenEnc: await encryptField(tx, ctx.tenantId, CALENDAR_TOKEN, token),
    includeTasks: old?.includeTasks ?? true,
    details: old?.details ?? "private",
  });
  // The token never goes into the audit log.
  await record(tx, actor, {
    action: old ? "calendar.reset" : "calendar.create",
    entityType: "calendar_feed",
    entityId: id,
    after: { includeTasks: old?.includeTasks ?? true, details: old?.details ?? "private" },
  });
  return { url: calendarUrl(appUrl, token) };
}

export async function setCalendarOptions(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof calendarOptionsInput>,
) {
  const f = await liveFeedOf(tx, ctx.userId);
  if (!f) throw new ValidationError("Make your calendar link first.");
  await tx
    .update(calendarFeeds)
    .set({ includeTasks: input.includeTasks, details: input.details })
    .where(eq(calendarFeeds.id, f.id));
  await record(tx, actor, {
    action: "calendar.options",
    entityType: "calendar_feed",
    entityId: f.id,
    before: { includeTasks: f.includeTasks, details: f.details },
    after: input,
  });
  return input;
}

export async function stopCalendarLink(tx: Tx, ctx: Subject, actor: AuditActor, now = new Date()) {
  const f = await liveFeedOf(tx, ctx.userId);
  if (!f) return { stopped: false };
  await tx.update(calendarFeeds).set({ revokedAt: now }).where(eq(calendarFeeds.id, f.id));
  await record(tx, actor, {
    action: "calendar.stop",
    entityType: "calendar_feed",
    entityId: f.id,
  });
  return { stopped: true };
}

/** The member's own calendar card: link (decrypted for them alone), options, last fetch. */
export async function myCalendar(tx: Tx, ctx: Subject, appUrl: string) {
  const f = await liveFeedOf(tx, ctx.userId);
  return {
    firmOn: await calendarLinksAllowed(tx),
    feed: f
      ? {
          url: calendarUrl(
            appUrl,
            await decryptField(tx, ctx.tenantId, CALENDAR_TOKEN, f.tokenEnc),
          ),
          includeTasks: f.includeTasks,
          details: f.details,
          lastFetchedAt: f.lastFetchedAt,
          fetchCount: f.fetchCount,
        }
      : null,
  };
}
export type MyCalendar = Awaited<ReturnType<typeof myCalendar>>;

export const firmCalendarInput = z.object({ enabled: z.boolean() });

/** The firm's switch. Switching off stops every member's link. */
export async function setFirmCalendar(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  input: z.output<typeof firmCalendarInput>,
  now = new Date(),
) {
  const before = await calendarLinksAllowed(tx);
  await tx
    .insert(tenantSettings)
    .values({ tenantId, calendarEnabled: input.enabled })
    .onConflictDoUpdate({
      target: tenantSettings.tenantId,
      set: { calendarEnabled: input.enabled },
    });
  const stopped = input.enabled
    ? []
    : await tx
        .update(calendarFeeds)
        .set({ revokedAt: now })
        .where(isNull(calendarFeeds.revokedAt))
        .returning({ id: calendarFeeds.id });
  await record(tx, actor, {
    action: "settings.calendar",
    entityType: "tenant",
    entityId: tenantId,
    before: { enabled: before },
    after: { enabled: input.enabled, linksStopped: stopped.length },
  });
  return { ...input, linksStopped: stopped.length };
}

// ---- The feed (public; the firm comes only from the token) -------------------------------------------

const TASK_LABEL: Record<TaskKind, string> = {
  call: "Call",
  follow_up: "Follow-up",
  whatsapp: "WhatsApp",
  meeting: "Meeting",
  documents: "Documents",
  other: "To do",
};
const VISIT_STATUS: Record<VisitStatus, IcsEvent["status"]> = {
  scheduled: "TENTATIVE",
  confirmed: "CONFIRMED",
  done: "CONFIRMED",
  no_show: "CONFIRMED",
  cancelled: "CANCELLED",
};
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
const seq = (d: Date) => Math.floor(d.getTime() / 1000) - 1_700_000_000;

/** The events for one member, in their own scope (built inside the firm's transaction). */
export async function calendarEvents(
  tx: Tx,
  s: PolicySubject,
  opts: { includeTasks: boolean; details: CalendarDetails; appUrl: string; host: string },
  now = new Date(),
): Promise<IcsEvent[]> {
  const from = new Date(now.getTime() - CALENDAR_PAST_DAYS * DAY);
  const to = new Date(now.getTime() + CALENDAR_AHEAD_DAYS * DAY);
  const names = opts.details === "names";
  const out: IcsEvent[] = [];
  if (can(s, "visit.read")) {
    const visits = await tx
      .select({
        id: siteVisits.id,
        leadId: siteVisits.leadId,
        at: siteVisits.scheduledAt,
        minutes: siteVisits.durationMinutes,
        status: siteVisits.status,
        pickup: siteVisits.pickup,
        pickupAt: siteVisits.pickupAt,
        updatedAt: siteVisits.updatedAt,
        project: projects.name,
        locality: projects.locality,
        city: projects.city,
        buyer: contacts.name,
      })
      .from(siteVisits)
      .innerJoin(leads, eq(leads.id, siteVisits.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .leftJoin(projects, eq(projects.id, siteVisits.projectId))
      .where(
        and(
          eq(siteVisits.agentId, s.userId),
          gte(siteVisits.scheduledAt, from),
          lt(siteVisits.scheduledAt, to),
          leadVisible(s),
        ),
      )
      .limit(500);
    for (const v of visits) {
      const suffix = v.status === "done" ? " (done)" : v.status === "no_show" ? " (no-show)" : "";
      const who = names ? ` with ${firstName(v.buyer)}` : "";
      out.push({
        uid: `visit-${v.id}@${opts.host}`,
        start: v.at,
        end: new Date(v.at.getTime() + v.minutes * 60_000),
        summary: `Site visit${who}${v.project ? ` · ${v.project}` : ""}${suffix}`,
        location: v.project ? [v.project, v.locality, v.city].filter(Boolean).join(", ") : null,
        description: [
          v.pickup
            ? `Pickup${v.pickupAt ? ` at ${formatTime(v.pickupAt)}` : ""}. The address is in the app.`
            : null,
          `Open in HomedizaCRM: ${new URL(`/leads/${v.leadId}`, opts.appUrl).toString()}`,
        ]
          .filter(Boolean)
          .join("\n"),
        url: new URL(`/leads/${v.leadId}`, opts.appUrl).toString(),
        status: VISIT_STATUS[v.status],
        sequence: seq(v.updatedAt),
        stamp: now,
        alarmMinutes: VISIT_ALARM_MINUTES,
      });
    }
  }
  if (opts.includeTasks && can(s, "lead.read")) {
    const open = await tx
      .select({
        id: tasks.id,
        leadId: tasks.leadId,
        title: tasks.title,
        kind: tasks.kind,
        dueAt: tasks.dueAt,
        updatedAt: tasks.updatedAt,
      })
      .from(tasks)
      .innerJoin(leads, eq(leads.id, tasks.leadId))
      .where(
        and(
          eq(tasks.assigneeId, s.userId),
          isNull(tasks.doneAt),
          gte(tasks.dueAt, from),
          lt(tasks.dueAt, to),
          leadVisible(s),
        ),
      )
      .limit(500);
    for (const t of open)
      out.push({
        uid: `task-${t.id}@${opts.host}`,
        start: t.dueAt,
        end: new Date(t.dueAt.getTime() + TASK_MINUTES * 60_000),
        summary: names ? `${TASK_LABEL[t.kind]}: ${t.title}` : TASK_LABEL[t.kind],
        description: `Open in HomedizaCRM: ${new URL(`/leads/${t.leadId}`, opts.appUrl).toString()}`,
        url: new URL(`/leads/${t.leadId}`, opts.appUrl).toString(),
        status: "CONFIRMED",
        sequence: seq(t.updatedAt),
        stamp: now,
      });
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * Serve a calendar link. The firm comes only from the token, trusted once a live link with its
 * blind index exists inside that firm under RLS, for an active member, with the firm's switch on.
 * Fetches are counted and audited at most once an hour.
 */
export async function openCalendar(
  token: string,
  appUrl: string,
  meta: { ip: string | null; userAgent: string | null; requestId: string | null },
  now = new Date(),
): Promise<string | null> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const [f] = await tx
      .select()
      .from(calendarFeeds)
      .where(
        and(
          eq(calendarFeeds.tokenHash, tokenHash(tenantId, token)),
          isNull(calendarFeeds.revokedAt),
        ),
      )
      .limit(1);
    if (!f || !(await calendarLinksAllowed(tx))) return null;
    const [m] = await tx
      .select({ status: memberships.status })
      .from(memberships)
      .where(eq(memberships.userId, f.userId));
    if (m?.status !== "active") return null;
    const subject = (await memberSubjects(tx)).find((x) => x.subject.userId === f.userId)?.subject;
    if (!subject) return null;
    await tx
      .update(calendarFeeds)
      .set({ fetchCount: sql`${calendarFeeds.fetchCount} + 1`, lastFetchedAt: now })
      .where(eq(calendarFeeds.id, f.id));
    const events = await calendarEvents(
      tx,
      subject,
      {
        includeTasks: f.includeTasks,
        details: f.details,
        appUrl,
        host: new URL(appUrl).host,
      },
      now,
    );
    if (!f.lastFetchedAt || now.getTime() - f.lastFetchedAt.getTime() > 3_600_000)
      await record(
        tx,
        { tenantId, userId: null, kind: "system", ...meta },
        {
          action: "calendar.fetch",
          entityType: "calendar_feed",
          entityId: f.id,
          after: { events: events.length },
        },
      );
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    return icsCalendar(`${firm?.name ?? "HomedizaCRM"} · my visits`, events);
  });
}
