import "server-only";
import {
  and,
  count,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { decryptOptional } from "@/server/crypto";
import { oneTrip } from "@/server/db/batch";
import { withTenant, type Tx } from "@/server/db/client";
import {
  bookingPayments,
  bookings,
  dailyDigests,
  leadScores,
  leads,
  memberships,
  pipelineStages,
  projects,
  roleGrants,
  siteVisits,
  tasks,
  teamMembers,
  teams,
  tenantSettings,
  tenants,
  userGrants,
} from "@/server/db/schema";
import { env } from "@/server/env";
import { sendEmail } from "@/server/notify";
import {
  bookingScope,
  can,
  resolvePermissions,
  type PolicySubject,
  type Role,
} from "@/server/policy";
import {
  DIGEST_KEEP_DAYS,
  PAYMENT_WINDOW_DAYS,
  QUIET_DAYS,
  isEmptyDigest,
  type DigestCounts,
  type DigestStatus,
} from "@/lib/digest";
import { formatDate, formatINR, formatTime } from "@/lib/format";
import { istDateKey, istDayStart } from "@/lib/ist";
import { uuidv7 } from "@/lib/uuid";
import { leadVisible } from "./leads";
import { MEMBER_EMAIL } from "./tenancy";

/**
 * M32 morning digest: what each member has on today, and for managers how the team did yesterday.
 * Built per member with that member's own permissions and scope, inside the firm's transaction.
 */

const DAY = 86_400_000;

export type DigestView = {
  day: string;
  counts: DigestCounts;
  firstVisit: { at: Date; project: string | null } | null;
};

/** Build one member's digest with their own scope. Counts only, apart from the first visit. */
export async function buildDigest(tx: Tx, s: PolicySubject, now = new Date()): Promise<DigestView> {
  const today = istDayStart(now);
  const tomorrow = istDayStart(now, 1);
  const yesterday = istDayStart(now, -1);
  const canLeads = can(s, "lead.read");

  const visitRows = can(s, "visit.read")
    ? await tx
        .select({ at: siteVisits.scheduledAt, pickup: siteVisits.pickup, project: projects.name })
        .from(siteVisits)
        .innerJoin(leads, eq(leads.id, siteVisits.leadId))
        .leftJoin(projects, eq(projects.id, siteVisits.projectId))
        .where(
          and(
            eq(siteVisits.agentId, s.userId),
            gte(siteVisits.scheduledAt, today),
            lt(siteVisits.scheduledAt, tomorrow),
            inArray(siteVisits.status, ["scheduled", "confirmed"]),
            leadVisible(s),
          ),
        )
        .orderBy(siteVisits.scheduledAt)
    : [];

  // Every count below is sent in one trip (oneTrip): same transaction, scope and filters.
  const myTasks = (before: Date, from?: Date) =>
    tx
      .select({ n: count() })
      .from(tasks)
      .innerJoin(leads, eq(leads.id, tasks.leadId))
      .where(
        and(
          eq(tasks.assigneeId, s.userId),
          isNull(tasks.doneAt),
          lt(tasks.dueAt, before),
          from ? gte(tasks.dueAt, from) : undefined,
          leadVisible(s),
        ),
      );

  const open = eq(pipelineStages.category, "open");
  const mine = and(eq(leads.ownerId, s.userId), leadVisible(s), open);
  const q: Record<string, SQLWrapper> = {};
  if (canLeads) {
    q.tasksToday = myTasks(tomorrow, today);
    q.overdue = myTasks(today);
    q.waiting = tx
      .select({ n: count() })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .where(
        and(mine, isNull(leads.firstRespondedAt), sql`${leads.firstResponseDueAt} IS NOT NULL`),
      );
    q.hotQuiet = tx
      .select({ n: count() })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .innerJoin(leadScores, eq(leadScores.leadId, leads.id))
      .where(
        and(
          mine,
          eq(leadScores.band, "hot"),
          lt(leads.lastActivityAt, new Date(now.getTime() - QUIET_DAYS * DAY)),
        ),
      );
    q.wentCold = tx
      .select({ n: count() })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .innerJoin(leadScores, eq(leadScores.leadId, leads.id))
      .where(and(mine, ne(leadScores.band, "hot"), gte(leadScores.cooledAt, yesterday)));
  }

  if (can(s, "booking.read")) {
    const due = (from: string | null, to: string) =>
      tx
        .select({ n: count() })
        .from(bookingPayments)
        .innerJoin(bookings, eq(bookings.id, bookingPayments.bookingId))
        .where(
          and(
            bookingScope(s, bookings.ownerId),
            sql`${bookings.stage} NOT IN ('tentative', 'cancelled')`,
            sql`${bookingPayments.receivedPaise} < ${bookingPayments.amountPaise}`,
            from ? gte(bookingPayments.dueOn, from) : undefined,
            from ? lte(bookingPayments.dueOn, to) : lt(bookingPayments.dueOn, to),
          ),
        );
    const todayKey = istDateKey(today);
    q.paymentsDue = due(todayKey, istDateKey(istDayStart(now, PAYMENT_WINDOW_DAYS)));
    q.paymentsOverdue = due(null, todayKey);
  }

  const seeTeam = can(s, "lead.read.team") || can(s, "lead.read.all");
  const seeTeamBookings = seeTeam && can(s, "booking.read");
  if (seeTeam) {
    const visible = leadVisible(s);
    const between = (col: Parameters<typeof gte>[0]) => and(gte(col, yesterday), lt(col, today));
    const visitsBy = (status: "done" | "no_show") =>
      tx
        .select({ n: count() })
        .from(siteVisits)
        .innerJoin(leads, eq(leads.id, siteVisits.leadId))
        .where(and(visible, eq(siteVisits.status, status), between(siteVisits.scheduledAt)));
    if (seeTeamBookings) {
      const booked = and(
        bookingScope(s, bookings.ownerId),
        sql`${bookings.stage} NOT IN ('tentative', 'cancelled')`,
        between(bookings.createdAt),
      );
      q.teamBookings = tx.select({ n: count() }).from(bookings).where(booked);
      q.teamBookingValue = tx
        .select({ v: sql<string>`coalesce(sum(${bookings.agreementValuePaise}), 0)::text` })
        .from(bookings)
        .where(booked);
    }
    q.teamNewLeads = tx
      .select({ n: count() })
      .from(leads)
      .where(and(visible, between(leads.createdAt)));
    q.teamVisitsDone = visitsBy("done");
    q.teamNoShows = visitsBy("no_show");
    q.teamVisitsToday = tx
      .select({ n: count() })
      .from(siteVisits)
      .innerJoin(leads, eq(leads.id, siteVisits.leadId))
      .where(
        and(
          visible,
          gte(siteVisits.scheduledAt, today),
          lt(siteVisits.scheduledAt, tomorrow),
          inArray(siteVisits.status, ["scheduled", "confirmed"]),
        ),
      );
    q.teamOverdueTasks = tx
      .select({ n: count() })
      .from(tasks)
      .innerJoin(leads, eq(leads.id, tasks.leadId))
      .where(and(visible, isNull(tasks.doneAt), lt(tasks.dueAt, today)));
  }

  const r = await oneTrip(tx, q);
  const num = (k: string) => (r[k] === null || r[k] === undefined ? 0 : Number(r[k]));
  const counts: DigestCounts = {
    visits: visitRows.length,
    pickups: visitRows.filter((v) => v.pickup).length,
    tasksToday: num("tasksToday"),
    overdue: num("overdue"),
    waiting: num("waiting"),
    hotQuiet: num("hotQuiet"),
    wentCold: num("wentCold"),
    paymentsDue: num("paymentsDue"),
    paymentsOverdue: num("paymentsOverdue"),
  };
  if (seeTeam)
    counts.team = {
      newLeads: num("teamNewLeads"),
      visitsDone: num("teamVisitsDone"),
      noShows: num("teamNoShows"),
      bookings: num("teamBookings"),
      bookingValuePaise: typeof r.teamBookingValue === "string" ? r.teamBookingValue : "0",
      visitsToday: num("teamVisitsToday"),
      overdueTasks: num("teamOverdueTasks"),
    };

  const first = visitRows[0];
  return {
    day: istDateKey(today),
    counts,
    firstVisit: first ? { at: first.at, project: first.project } : null,
  };
}

/** Every active member as a policy subject: role, grants and teams, read inside the firm. */
export async function memberSubjects(tx: Tx) {
  const ms = await tx
    .select({
      userId: memberships.userId,
      role: memberships.role,
      digestEmail: memberships.digestEmail,
      emailEnc: memberships.emailEnc,
    })
    .from(memberships)
    .where(eq(memberships.status, "active"));
  const rg = (await tx
    .select({
      role: roleGrants.role,
      permission: roleGrants.permission,
      granted: roleGrants.granted,
    })
    .from(roleGrants)) as { role: Role; permission: string; granted: boolean }[];
  const ug = await tx
    .select({ userId: userGrants.userId, permission: userGrants.permission })
    .from(userGrants);
  const tm = await tx
    .select({ teamId: teamMembers.teamId, userId: teamMembers.userId })
    .from(teamMembers);
  const tl = await tx.select({ id: teams.id, managerUserId: teams.managerUserId }).from(teams);
  return ms.map((m) => {
    const role = m.role as Role;
    const teamIds = [
      ...new Set([
        ...tm.filter((x) => x.userId === m.userId).map((x) => x.teamId),
        ...tl.filter((x) => x.managerUserId === m.userId).map((x) => x.id),
      ]),
    ];
    const subject: PolicySubject = {
      userId: m.userId,
      role,
      teamIds,
      permissions: resolvePermissions(
        role,
        rg.filter((g) => g.role === role),
        ug.filter((g) => g.userId === m.userId).map((g) => g.permission),
      ),
    };
    return { subject, digestEmail: m.digestEmail, emailEnc: m.emailEnc };
  });
}

// ---- The email ---------------------------------------------------------------------------------------

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The email text. It names no buyer and holds no phone or email address, only counts, the first
 * visit's time and project, and a link to the app.
 */
export function digestEmail(
  d: DigestView,
  firm: string,
  link: string,
): { subject: string; text: string } {
  const c = d.counts;
  const lines: string[] = [];
  if (c.visits)
    lines.push(
      `• ${plural(c.visits, "site visit", "site visits")} today${
        d.firstVisit
          ? `, first at ${formatTime(d.firstVisit.at)}${d.firstVisit.project ? ` (${d.firstVisit.project})` : ""}`
          : ""
      }${c.pickups ? `, ${plural(c.pickups, "pickup", "pickups")}` : ""}`,
    );
  if (c.tasksToday) lines.push(`• ${plural(c.tasksToday, "follow-up", "follow-ups")} due today`);
  if (c.overdue) lines.push(`• ${plural(c.overdue, "follow-up", "follow-ups")} overdue`);
  if (c.waiting)
    lines.push(`• ${plural(c.waiting, "new lead", "new leads")} waiting for a first call`);
  if (c.hotQuiet)
    lines.push(
      `• ${plural(c.hotQuiet, "hot lead", "hot leads")} not touched in ${QUIET_DAYS}+ days`,
    );
  if (c.wentCold) lines.push(`• ${plural(c.wentCold, "lead", "leads")} went cold since yesterday`);
  if (c.paymentsDue)
    lines.push(
      `• ${plural(c.paymentsDue, "buyer payment", "buyer payments")} due in the next ${PAYMENT_WINDOW_DAYS} days`,
    );
  if (c.paymentsOverdue)
    lines.push(`• ${plural(c.paymentsOverdue, "buyer payment", "buyer payments")} overdue`);
  const t = c.team;
  const team = t
    ? [
        "",
        "Your team yesterday:",
        `• ${plural(t.newLeads, "new lead", "new leads")}, ${plural(t.visitsDone, "visit", "visits")} done, ${plural(t.noShows, "no-show", "no-shows")}`,
        `• ${plural(t.bookings, "booking", "bookings")}${t.bookings ? ` (${formatINR(BigInt(t.bookingValuePaise))})` : ""}`,
        `Today: ${plural(t.visitsToday, "site visit", "site visits")} across the team, ${plural(t.overdueTasks, "follow-up", "follow-ups")} overdue.`,
      ]
    : [];
  const headline = [
    c.visits ? plural(c.visits, "visit", "visits") : null,
    c.tasksToday + c.overdue ? plural(c.tasksToday + c.overdue, "follow-up", "follow-ups") : null,
  ]
    .filter(Boolean)
    .join(", ");
  return {
    subject: `Your day${headline ? `: ${headline}` : ""} · ${formatDate(new Date(`${d.day}T12:00:00+05:30`))}`,
    text: [
      `Good morning. Here is your day at ${firm}.`,
      "",
      ...(lines.length ? lines : ["Nothing due for you today."]),
      ...team,
      "",
      `Open your day: ${link}`,
      "",
      "You get this every morning. Switch it off from your Today page.",
    ].join("\n"),
  };
}

/** The morning window (IST): the worker's 5-minute sweep sends from 7:30 to 11:00. */
export function digestDue(now: Date) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  })
    .format(now)
    .split(":")
    .map(Number) as [number, number];
  const minutes = h * 60 + m;
  return minutes >= 7 * 60 + 30 && minutes < 11 * 60;
}

// ---- The morning run ---------------------------------------------------------------------------------

type Outgoing = { id: string; to: string; subject: string; text: string };

/**
 * Look at every active member once per IST day (a rerun skips who was already done), store the
 * counts, and email those who want it and have something on. Emails go after the transaction.
 */
export async function sendDigests(tenantId: string, now = new Date()) {
  const day = istDateKey(istDayStart(now));
  const report = { looked: 0, sent: 0, empty: 0, off: 0, failed: 0 };
  const outgoing = await withTenant({ tenantId }, async (tx) => {
    const [settings] = await tx
      .select({ enabled: tenantSettings.digestEnabled })
      .from(tenantSettings)
      .limit(1);
    const firmOn = settings?.enabled ?? true;
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    const link = new URL("/today", env().APP_URL).toString();
    const out: Outgoing[] = [];
    for (const m of await memberSubjects(tx)) {
      // Claim the day first, so two runs never both send.
      const id = uuidv7();
      const claimed = await tx
        .insert(dailyDigests)
        .values({ id, tenantId, userId: m.subject.userId, day, status: "off" })
        .onConflictDoNothing()
        .returning({ id: dailyDigests.id });
      if (!claimed.length) continue;
      report.looked++;
      const d = await buildDigest(tx, m.subject, now);
      const to = await decryptOptional(tx, tenantId, MEMBER_EMAIL, m.emailEnc);
      const status: DigestStatus =
        !firmOn || !m.digestEmail
          ? "off"
          : isEmptyDigest(d.counts)
            ? "empty"
            : to
              ? "sent"
              : "no_email";
      await tx
        .update(dailyDigests)
        .set({ status, counts: d.counts, sentAt: status === "sent" ? now : null })
        .where(eq(dailyDigests.id, id));
      if (status === "sent" && to) out.push({ id, to, ...digestEmail(d, firm?.name ?? "", link) });
      else if (status === "empty") report.empty++;
      else report.off++;
    }
    await record(
      tx,
      { tenantId, userId: null, kind: "system", requestId: `digest-${day}` },
      {
        action: "digest.run",
        entityType: "tenant",
        entityId: tenantId,
        after: { day, looked: report.looked, emails: out.length, empty: report.empty },
      },
    );
    return out;
  });
  for (const m of outgoing) {
    try {
      await sendEmail({ to: m.to, subject: m.subject, text: m.text });
      report.sent++;
    } catch {
      report.failed++;
      await withTenant({ tenantId }, (tx) =>
        tx
          .update(dailyDigests)
          .set({ status: "failed", sentAt: null })
          .where(eq(dailyDigests.id, m.id)),
      );
      console.error("[digest] email failed");
    }
  }
  return report;
}

/** Retention: digest rows older than DIGEST_KEEP_DAYS. */
export async function pruneDigests(tx: Tx, now = new Date()) {
  const cutoff = istDateKey(new Date(now.getTime() - DIGEST_KEEP_DAYS * DAY));
  return tx
    .delete(dailyDigests)
    .where(lt(dailyDigests.day, cutoff))
    .returning({ id: dailyDigests.id });
}

// ---- Settings ----------------------------------------------------------------------------------------

export const myDigestInput = z.object({ email: z.boolean() });

/** A member switches their own morning email on or off. */
export async function setMyDigest(
  tx: Tx,
  s: PolicySubject,
  actor: AuditActor,
  input: z.output<typeof myDigestInput>,
) {
  const [before] = await tx
    .select({ email: memberships.digestEmail, id: memberships.id })
    .from(memberships)
    .where(eq(memberships.userId, s.userId));
  if (!before) return { email: input.email };
  await tx
    .update(memberships)
    .set({ digestEmail: input.email })
    .where(eq(memberships.id, before.id));
  await record(tx, actor, {
    action: "digest.preference",
    entityType: "membership",
    entityId: before.id,
    before: { email: before.email },
    after: { email: input.email },
  });
  return { email: input.email };
}

export const firmDigestInput = z.object({ enabled: z.boolean() });

/** The firm's switch for everyone's morning email. */
export async function setFirmDigest(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  input: z.output<typeof firmDigestInput>,
) {
  const [before] = await tx
    .select({ enabled: tenantSettings.digestEnabled })
    .from(tenantSettings)
    .limit(1);
  await tx
    .insert(tenantSettings)
    .values({ tenantId, digestEnabled: input.enabled })
    .onConflictDoUpdate({ target: tenantSettings.tenantId, set: { digestEnabled: input.enabled } });
  await record(tx, actor, {
    action: "settings.digest",
    entityType: "tenant",
    entityId: tenantId,
    before: { enabled: before?.enabled ?? true },
    after: { enabled: input.enabled },
  });
  return input;
}

/** What the Today card shows: the member's digest now, their switch and the last email. */
export async function myDigest(tx: Tx, s: PolicySubject, now = new Date()) {
  const d = await buildDigest(tx, s, now);
  // Three settings in one trip; the last sent digest keeps its own query (it returns a date).
  const one = await oneTrip(tx, {
    email: tx
      .select({ email: memberships.digestEmail })
      .from(memberships)
      // This firm's row only: someone in two firms can read their own membership in both.
      .where(
        and(eq(memberships.userId, s.userId), sql`${memberships.tenantId} = app_current_tenant()`),
      ),
    enabled: tx.select({ enabled: tenantSettings.digestEnabled }).from(tenantSettings).limit(1),
    firm: tx
      .select({ name: tenants.name })
      .from(tenants)
      .where(sql`${tenants.id} = app_current_tenant()`),
  });
  const [last] = await tx
    .select({ day: dailyDigests.day, status: dailyDigests.status, sentAt: dailyDigests.sentAt })
    .from(dailyDigests)
    .where(and(eq(dailyDigests.userId, s.userId), eq(dailyDigests.status, "sent")))
    .orderBy(sql`${dailyDigests.day} desc`)
    .limit(1);
  return {
    ...d,
    preview: digestEmail(
      d,
      typeof one.firm === "string" ? one.firm : "",
      new URL("/today", env().APP_URL).toString(),
    ),
    empty: isEmptyDigest(d.counts),
    email: typeof one.email === "boolean" ? one.email : true,
    firmOn: typeof one.enabled === "boolean" ? one.enabled : true,
    lastSentAt: last?.sentAt ?? null,
  };
}
export type MyDigest = Awaited<ReturnType<typeof myDigest>>;
