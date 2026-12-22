import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  handoverMoves,
  handovers,
  leadProjects,
  leads,
  memberships,
  projects,
  siteVisits,
  tasks,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import { OPEN_VISIT_STATUSES } from "@/lib/followup-options";
import {
  HANDOVER_KINDS,
  HANDOVER_SPLITS,
  MAX_LEAVE_DAYS,
  NO_PROJECT,
  type HandoverCounts,
} from "@/lib/handover";
import { uuidv7 } from "@/lib/uuid";
import { memberSubjects } from "./digest";
import { addActivity, firstResponseDue, leadVisible } from "./leads";
import { notify } from "./notifications";

/**
 * M34 lead handover: move a member's open leads, with their open follow-ups and upcoming site
 * visits, to other members in one go, because they are leaving the firm or for leave cover (handed
 * back on the return date). Only leads in the caller's own lead scope move.
 */

type Subject = PolicySubject & { tenantId: string };
const DAY = 86_400_000;
/** A uuid no row has, so an empty "only these" list matches nothing. */
const NONE = "00000000-0000-0000-0000-000000000000";

/** Open leads owned by `userId` that the caller may see. */
function openLeadsOf(ctx: PolicySubject, userId: string) {
  return and(
    eq(leads.ownerId, userId),
    isNull(leads.closedAt),
    isNull(leads.mergedIntoId),
    leadVisible(ctx),
  );
}

/** Members who can take leads: active and allowed to work leads (channel partners cannot). */
async function takers(tx: Tx, exclude: string) {
  const subs = await memberSubjects(tx);
  return subs.map((s) => s.subject).filter((s) => s.userId !== exclude && can(s, "lead.update"));
}

async function namesOf(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function openLoad(tx: Tx, userIds: string[]) {
  if (!userIds.length) return new Map<string, number>();
  const rows = await tx
    .select({ ownerId: leads.ownerId, n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(inArray(leads.ownerId, userIds), isNull(leads.closedAt), isNull(leads.deletedAt)))
    .groupBy(leads.ownerId);
  return new Map(rows.map((r) => [r.ownerId!, r.n]));
}

/** First project each lead is interested in (by when it was added). */
async function projectOf(tx: Tx, leadIds: string[]) {
  if (!leadIds.length) return new Map<string, string>();
  const rows = await tx
    .select({ leadId: leadProjects.leadId, projectId: leadProjects.projectId })
    .from(leadProjects)
    .where(inArray(leadProjects.leadId, leadIds))
    .orderBy(asc(leadProjects.createdAt));
  const m = new Map<string, string>();
  for (const r of rows) if (!m.has(r.leadId)) m.set(r.leadId, r.projectId);
  return m;
}

// ---- Preview -----------------------------------------------------------------------------------------

/** The people whose leads the caller can hand over, with how many open leads each has. */
export async function handoverPeople(tx: Tx, ctx: Subject) {
  const ms = await tx
    .select({ userId: memberships.userId, status: memberships.status, role: memberships.role })
    .from(memberships)
    .where(ne(memberships.role, "channel_partner"));
  const counts = await tx
    .select({ ownerId: leads.ownerId, n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(isNull(leads.closedAt), isNull(leads.mergedIntoId), leadVisible(ctx)))
    .groupBy(leads.ownerId);
  const byOwner = new Map(counts.map((c) => [c.ownerId, c.n]));
  const names = await namesOf(
    tx,
    ms.map((m) => m.userId),
  );
  return ms
    .map((m) => ({
      userId: m.userId,
      name: names.get(m.userId) ?? "",
      active: m.status === "active",
      openLeads: byOwner.get(m.userId) ?? 0,
    }))
    .filter((p) => p.openLeads > 0 || p.active)
    .sort((a, b) => b.openLeads - a.openLeads || a.name.localeCompare(b.name));
}

export async function handoverPreview(tx: Tx, ctx: Subject, fromUserId: string, now = new Date()) {
  const [from] = await tx
    .select({ status: memberships.status })
    .from(memberships)
    .where(eq(memberships.userId, fromUserId));
  if (!from) throw new NotFoundError();
  const open = await tx.select({ id: leads.id }).from(leads).where(openLeadsOf(ctx, fromUserId));
  const ids = open.map((l) => l.id);
  const [taskN] = ids.length
    ? await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(tasks)
        .where(
          and(inArray(tasks.leadId, ids), eq(tasks.assigneeId, fromUserId), isNull(tasks.doneAt)),
        )
    : [{ n: 0 }];
  const [visitN] = ids.length
    ? await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(siteVisits)
        .where(
          and(
            inArray(siteVisits.leadId, ids),
            eq(siteVisits.agentId, fromUserId),
            inArray(siteVisits.status, [...OPEN_VISIT_STATUSES]),
            gte(siteVisits.scheduledAt, now),
          ),
        )
    : [{ n: 0 }];
  const proj = await projectOf(tx, ids);
  const tally = new Map<string, number>();
  for (const id of ids) {
    const k = proj.get(id) ?? NO_PROJECT;
    tally.set(k, (tally.get(k) ?? 0) + 1);
  }
  const pids = [...tally.keys()].filter((k) => k !== NO_PROJECT);
  const pnames = new Map(
    pids.length
      ? (
          await tx
            .select({ id: projects.id, name: projects.name })
            .from(projects)
            .where(inArray(projects.id, pids))
        ).map((p) => [p.id, p.name])
      : [],
  );
  const people = await takers(tx, fromUserId);
  const load = await openLoad(
    tx,
    people.map((p) => p.userId),
  );
  const names = await namesOf(tx, [fromUserId, ...people.map((p) => p.userId)]);
  const active = await tx
    .select({ id: handovers.id, returnAt: handovers.returnAt })
    .from(handovers)
    .where(and(eq(handovers.fromUserId, fromUserId), eq(handovers.status, "active")))
    .limit(1);
  return {
    fromUserId,
    fromName: names.get(fromUserId) ?? "",
    fromActive: from.status === "active",
    onLeaveUntil: active[0]?.returnAt ?? null,
    counts: { leads: ids.length, tasks: taskN?.n ?? 0, visits: visitN?.n ?? 0 },
    projects: [...tally.entries()]
      .map(([id, n]) => ({ id, name: id === NO_PROJECT ? "" : (pnames.get(id) ?? ""), n }))
      .sort((a, b) => b.n - a.n),
    takers: people
      .map((p) => ({
        userId: p.userId,
        name: names.get(p.userId) ?? "",
        openLeads: load.get(p.userId) ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
export type HandoverPreview = Awaited<ReturnType<typeof handoverPreview>>;

// ---- Start -------------------------------------------------------------------------------------------

export const startHandoverInput = z
  .object({
    fromUserId: z.uuid(),
    kind: z.enum(HANDOVER_KINDS),
    /** Leave cover: the day they are back (YYYY-MM-DD, IST); leads go back that morning. */
    returnOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    split: z.enum(HANDOVER_SPLITS),
    toUserIds: z.array(z.uuid()).max(50).default([]),
    /** split=project: project id (or "none") → member. */
    byProject: z.record(z.string().max(40), z.uuid()).default({}),
  })
  .superRefine((v, c) => {
    if (v.kind === "leave" && !v.returnOn)
      c.addIssue({ code: "custom", path: ["returnOn"], message: "Pick the day they are back." });
    if (v.split !== "project" && !v.toUserIds.length)
      c.addIssue({ code: "custom", path: ["toUserIds"], message: "Pick who takes the leads." });
    if (v.split === "one" && v.toUserIds.length > 1)
      c.addIssue({ code: "custom", path: ["toUserIds"], message: "Pick one person." });
  });

/** 07:00 IST on the given day. */
const returnMoment = (day: string) => new Date(`${day}T07:00:00+05:30`);

/** Move leads (with their open follow-ups and upcoming visits) from one member to others. */
async function moveLeads(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  actorUserId: string,
  plan: Map<string, string[]>,
  fromUserId: string,
  handoverId: string,
  event: "handover" | "handback",
  now: Date,
  /** Handing back: only the follow-ups and visits the handover moved. */
  only?: { taskIds: string[]; visitIds: string[] },
) {
  let movedTasks = 0;
  let movedVisits = 0;
  const byLead = new Map<string, { taskIds: string[]; visitIds: string[] }>();
  const due = await firstResponseDue(tx, now);
  for (const [to, ids] of plan) {
    if (!ids.length) continue;
    await tx.update(leads).set({ ownerId: to }).where(inArray(leads.id, ids));
    // Leads nobody has answered yet: the new owner gets a fresh first-response clock.
    await tx
      .update(leads)
      .set({ firstResponseDueAt: due, slaBreachedAt: null })
      .where(and(inArray(leads.id, ids), isNull(leads.firstRespondedAt)));
    const t = await tx
      .update(tasks)
      .set({ assigneeId: to })
      .where(
        and(
          inArray(tasks.leadId, ids),
          eq(tasks.assigneeId, fromUserId),
          isNull(tasks.doneAt),
          only ? inArray(tasks.id, [...only.taskIds, NONE]) : undefined,
        ),
      )
      .returning({ id: tasks.id, leadId: tasks.leadId });
    const v = await tx
      .update(siteVisits)
      .set({ agentId: to })
      .where(
        and(
          inArray(siteVisits.leadId, ids),
          eq(siteVisits.agentId, fromUserId),
          inArray(siteVisits.status, [...OPEN_VISIT_STATUSES]),
          gte(siteVisits.scheduledAt, now),
          only ? inArray(siteVisits.id, [...only.visitIds, NONE]) : undefined,
        ),
      )
      .returning({ id: siteVisits.id, leadId: siteVisits.leadId });
    movedTasks += t.length;
    movedVisits += v.length;
    for (const x of t) {
      const e = byLead.get(x.leadId) ?? { taskIds: [], visitIds: [] };
      e.taskIds.push(x.id);
      byLead.set(x.leadId, e);
    }
    for (const x of v) {
      const e = byLead.get(x.leadId) ?? { taskIds: [], visitIds: [] };
      e.visitIds.push(x.id);
      byLead.set(x.leadId, e);
    }
    for (const leadId of ids) {
      // A handover is not buyer activity: it neither touches the lead nor counts as a response.
      await addActivity(
        tx,
        tenantId,
        leadId,
        actorUserId,
        "reassigned",
        { from: fromUserId, to, handoverId, event },
        false,
        false,
      );
      await record(tx, actor, {
        action: "lead.reassign",
        entityType: "lead",
        entityId: leadId,
        before: { ownerId: fromUserId },
        after: { ownerId: to, handoverId, event },
      });
    }
  }
  return { tasks: movedTasks, visits: movedVisits, byLead };
}

export async function startHandover(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof startHandoverInput>,
  now = new Date(),
) {
  const [from] = await tx
    .select({ status: memberships.status })
    .from(memberships)
    .where(eq(memberships.userId, input.fromUserId));
  if (!from) throw new NotFoundError();
  let returnAt: Date | null = null;
  if (input.kind === "leave") {
    returnAt = returnMoment(input.returnOn!);
    if (returnAt.getTime() <= now.getTime())
      throw new ValidationError("Pick a day after today.", { returnOn: ["Pick a later day."] });
    if (returnAt.getTime() - now.getTime() > MAX_LEAVE_DAYS * DAY)
      throw new ValidationError(`Leave cover can run up to ${MAX_LEAVE_DAYS} days.`, {
        returnOn: [`Up to ${MAX_LEAVE_DAYS} days.`],
      });
    if (from.status !== "active")
      throw new ValidationError("This person has left the firm; hand over for good instead.");
    const [busy] = await tx
      .select({ id: handovers.id })
      .from(handovers)
      .where(and(eq(handovers.fromUserId, input.fromUserId), eq(handovers.status, "active")))
      .limit(1);
    if (busy)
      throw new ValidationError("Their leave cover is already running. Bring it back first.");
  }

  const allowed = new Set((await takers(tx, input.fromUserId)).map((s) => s.userId));
  const chosen =
    input.split === "project"
      ? [...new Set(Object.values(input.byProject))]
      : [...new Set(input.toUserIds)];
  if (!chosen.length || chosen.some((u) => !allowed.has(u)))
    throw new ValidationError("Pick people in your firm who can take leads.", {
      toUserIds: ["Pick someone."],
    });

  const open = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(openLeadsOf(ctx, input.fromUserId))
    .orderBy(desc(leads.lastActivityAt));
  if (!open.length) throw new ValidationError("They have no open leads to hand over.");
  const ids = open.map((l) => l.id);

  const plan = new Map<string, string[]>(chosen.map((u) => [u, []]));
  if (input.split === "project") {
    const proj = await projectOf(tx, ids);
    for (const id of ids) {
      const to = input.byProject[proj.get(id) ?? NO_PROJECT];
      if (!to)
        throw new ValidationError("Pick someone for every project.", {
          byProject: ["Pick someone for every project."],
        });
      plan.get(to)!.push(id);
    }
  } else {
    // Evenly: each lead goes to whoever has the fewest open leads so far (counting this handover).
    const load = await openLoad(tx, chosen);
    const n = new Map(chosen.map((u) => [u, load.get(u) ?? 0]));
    for (const id of ids) {
      const to = [...n.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0]![0];
      plan.get(to)!.push(id);
      n.set(to, n.get(to)! + 1);
    }
  }

  const id = uuidv7();
  await tx.insert(handovers).values({
    id,
    tenantId: ctx.tenantId,
    fromUserId: input.fromUserId,
    kind: input.kind,
    split: input.split,
    status: input.kind === "leave" ? "active" : "done",
    returnAt,
    counts: { leads: 0, tasks: 0, visits: 0 },
    createdBy: ctx.userId,
  });
  const moved = await moveLeads(
    tx,
    ctx.tenantId,
    actor,
    ctx.userId,
    plan,
    input.fromUserId,
    id,
    "handover",
    now,
  );
  await tx.insert(handoverMoves).values(
    [...plan.entries()].flatMap(([to, ls]) =>
      ls.map((leadId) => ({
        id: uuidv7(),
        tenantId: ctx.tenantId,
        handoverId: id,
        leadId,
        toUserId: to,
        taskIds: moved.byLead.get(leadId)?.taskIds ?? [],
        visitIds: moved.byLead.get(leadId)?.visitIds ?? [],
      })),
    ),
  );
  const counts: HandoverCounts = { leads: ids.length, tasks: moved.tasks, visits: moved.visits };
  await tx.update(handovers).set({ counts }).where(eq(handovers.id, id));

  const names = await namesOf(tx, [input.fromUserId]);
  for (const [to, ls] of plan)
    if (ls.length && to !== ctx.userId)
      await notify(tx, ctx.tenantId, [to], "handover", null, {
        handoverId: id,
        n: ls.length,
        detail:
          `${ls.length} ${ls.length === 1 ? "lead" : "leads"} from ${names.get(input.fromUserId) ?? ""}`.slice(
            0,
            140,
          ),
      });
  await record(tx, actor, {
    action: "handover.start",
    entityType: "handover",
    entityId: id,
    after: {
      fromUserId: input.fromUserId,
      kind: input.kind,
      split: input.split,
      returnAt: returnAt?.toISOString() ?? null,
      to: Object.fromEntries([...plan.entries()].map(([u, ls]) => [u, ls.length])),
      ...counts,
    },
  });
  return {
    id,
    ...counts,
    perPerson: [...plan.entries()].map(([userId, ls]) => ({ userId, n: ls.length })),
  };
}

// ---- Hand back ---------------------------------------------------------------------------------------

/**
 * Leave cover ends: each lead the handover moved goes back to the member, with its open follow-ups
 * and upcoming visits, unless it has been closed or reassigned to someone else since.
 */
export async function returnHandover(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  actorUserId: string | null,
  handoverId: string,
  now = new Date(),
) {
  const [h] = await tx.select().from(handovers).where(eq(handovers.id, handoverId)).limit(1);
  if (!h) throw new NotFoundError();
  if (h.kind !== "leave" || h.status !== "active")
    throw new ValidationError("Only running leave cover can be brought back.");
  const [from] = await tx
    .select({ status: memberships.status })
    .from(memberships)
    .where(eq(memberships.userId, h.fromUserId));
  const moves = await tx
    .select({
      id: handoverMoves.id,
      leadId: handoverMoves.leadId,
      to: handoverMoves.toUserId,
      taskIds: handoverMoves.taskIds,
      visitIds: handoverMoves.visitIds,
    })
    .from(handoverMoves)
    .innerJoin(leads, eq(leads.id, handoverMoves.leadId))
    .where(
      and(
        eq(handoverMoves.handoverId, h.id),
        isNull(handoverMoves.returnedAt),
        // Still with the person covering, and still open.
        sql`${leads.ownerId} = ${handoverMoves.toUserId}`,
        isNull(leads.closedAt),
        isNull(leads.deletedAt),
      ),
    );
  let back = { tasks: 0, visits: 0 };
  if (from?.status === "active" && moves.length) {
    // Each covering member hands their share back.
    const byTo = new Map<string, typeof moves>();
    for (const m of moves) byTo.set(m.to, [...(byTo.get(m.to) ?? []), m]);
    for (const [to, ms] of byTo) {
      const r = await moveLeads(
        tx,
        tenantId,
        actor,
        actorUserId ?? h.fromUserId,
        new Map([[h.fromUserId, ms.map((m) => m.leadId)]]),
        to,
        h.id,
        "handback",
        now,
        { taskIds: ms.flatMap((m) => m.taskIds), visitIds: ms.flatMap((m) => m.visitIds) },
      );
      back = { tasks: back.tasks + r.tasks, visits: back.visits + r.visits };
    }
    await tx
      .update(handoverMoves)
      .set({ returnedAt: now })
      .where(
        inArray(
          handoverMoves.id,
          moves.map((m) => m.id),
        ),
      );
  }
  const returned = from?.status === "active" ? moves.length : 0;
  await tx
    .update(handovers)
    .set({ status: "returned", returnedAt: now, counts: { ...h.counts, returned } })
    .where(eq(handovers.id, h.id));
  if (returned)
    await notify(tx, tenantId, [h.fromUserId], "handover", null, {
      handoverId: h.id,
      n: returned,
      detail: `Welcome back: ${returned} ${returned === 1 ? "lead is" : "leads are"} yours again`,
    });
  await record(tx, actor, {
    action: "handover.return",
    entityType: "handover",
    entityId: h.id,
    after: { returned, kept: h.counts.leads - returned, ...back },
  });
  return { returned, ...back };
}

/** Leave cover whose return day has come (worker sweep and daily cron). */
export async function returnDueHandovers(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const due = await tx
      .select({ id: handovers.id })
      .from(handovers)
      .where(and(eq(handovers.status, "active"), lte(handovers.returnAt, now)))
      .limit(50);
    let returned = 0;
    for (const d of due) {
      const r = await returnHandover(
        tx,
        tenantId,
        { tenantId, userId: null, kind: "system", ip: null, userAgent: null, requestId: null },
        null,
        d.id,
        now,
      );
      returned += r.returned;
    }
    return { handovers: due.length, returned };
  });
}

// ---- History -----------------------------------------------------------------------------------------

export async function recentHandovers(tx: Tx) {
  const rows = await tx.select().from(handovers).orderBy(desc(handovers.createdAt)).limit(20);
  const per = rows.length
    ? await tx
        .select({
          handoverId: handoverMoves.handoverId,
          to: handoverMoves.toUserId,
          n: sql<number>`count(*)::int`,
        })
        .from(handoverMoves)
        .where(
          inArray(
            handoverMoves.handoverId,
            rows.map((r) => r.id),
          ),
        )
        .groupBy(handoverMoves.handoverId, handoverMoves.toUserId)
    : [];
  const names = await namesOf(tx, [
    ...new Set([...rows.flatMap((r) => [r.fromUserId, r.createdBy]), ...per.map((p) => p.to)]),
  ]);
  return rows.map((r) => ({
    id: r.id,
    fromName: names.get(r.fromUserId) ?? "",
    byName: names.get(r.createdBy) ?? "",
    kind: r.kind,
    split: r.split,
    status: r.status,
    returnAt: r.returnAt,
    returnedAt: r.returnedAt,
    counts: r.counts,
    createdAt: r.createdAt,
    to: per
      .filter((p) => p.handoverId === r.id)
      .map((p) => ({ name: names.get(p.to) ?? "", n: p.n }))
      .sort((a, b) => b.n - a.n),
  }));
}
export type RecentHandover = Awaited<ReturnType<typeof recentHandovers>>[number];
