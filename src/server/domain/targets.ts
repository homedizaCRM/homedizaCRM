import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import {
  bookings,
  contacts,
  incentives,
  leads,
  memberships,
  projects,
  salesTargets,
  siteVisits,
  tenantSettings,
  units,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import {
  can,
  canHaveTargets,
  incentiveScope,
  targetScope,
  type PolicySubject,
} from "@/server/policy";
import { confirmedBooking } from "./bookings";
import { istDateKey, parseINR } from "@/lib/format";
import { parsePercent } from "@/lib/pricing";
import {
  DEFAULT_INCENTIVE_PLAN,
  incentivePlan,
  monthStart,
  nextMonthStart,
  prevMonth,
  SELLING_ROLES,
  type IncentivePlan,
} from "@/lib/targets";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";

type Subject = PolicySubject & { tenantId: string };

const big = (v: string | null | undefined) => BigInt(v ?? "0");
const monthField = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month.")
  .transform((v) => monthStart(v)!);

/** The current month in IST, as "2026-12". */
export const thisMonth = (now = new Date()) => istDateKey(now).slice(0, 7);

export async function planOf(tx: Tx): Promise<IncentivePlan> {
  const [s] = await tx.select({ plan: tenantSettings.incentivePlan }).from(tenantSettings).limit(1);
  const parsed = incentivePlan.safeParse(s?.plan ?? DEFAULT_INCENTIVE_PLAN);
  return parsed.success ? parsed.data : DEFAULT_INCENTIVE_PLAN;
}

// ---- The board ------------------------------------------------------------------------------------

/**
 * Progress for one month: each member in the subject's target scope with their targets, visits
 * done, confirmed bookings, booking value, brokerage and (where the subject may see it) incentive.
 */
export async function teamBoard(tx: Tx, ctx: Subject, month: string) {
  const start = monthStart(month);
  if (!start) throw new ValidationError("Pick a month.");
  const end = nextMonthStart(start);

  const targets = await tx
    .select()
    .from(salesTargets)
    .where(and(eq(salesTargets.month, start), targetScope(ctx, salesTargets.userId)));
  const visitDay = sql`(${siteVisits.scheduledAt} at time zone 'Asia/Kolkata')::date`;
  const visits = await tx
    .select({ userId: siteVisits.agentId, n: sql<number>`count(*)::int` })
    .from(siteVisits)
    .where(
      and(
        eq(siteVisits.status, "done"),
        sql`${visitDay} >= ${start}`,
        sql`${visitDay} < ${end}`,
        targetScope(ctx, siteVisits.agentId),
      ),
    )
    .groupBy(siteVisits.agentId);
  const sold = await tx
    .select({
      userId: bookings.ownerId,
      n: sql<number>`count(*)::int`,
      value: sql<string>`sum(${bookings.agreementValuePaise})::text`,
      commission: sql<string>`sum(${bookings.commissionPaise})::text`,
    })
    .from(bookings)
    .where(
      and(
        confirmedBooking(),
        isNotNull(bookings.ownerId),
        gte(bookings.bookedOn, start),
        lt(bookings.bookedOn, end),
        targetScope(ctx, bookings.ownerId),
      ),
    )
    .groupBy(bookings.ownerId);
  const earned = await tx
    .select({
      userId: incentives.userId,
      amount: sql<string>`sum(${incentives.amountPaise})::text`,
    })
    .from(incentives)
    .where(
      and(
        eq(incentives.month, start),
        sql`${incentives.status} <> 'cancelled'`,
        incentiveScope(ctx, incentives.userId),
      ),
    )
    .groupBy(incentives.userId);

  const active = new Set<string>([
    ...targets.map((x) => x.userId),
    ...visits.map((x) => x.userId),
    ...sold.map((x) => x.userId!),
  ]);
  const people = await tx
    .select({ userId: memberships.userId, role: memberships.role, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.status, "active"),
        targetScope(ctx, memberships.userId),
        active.size
          ? or(
              inArray(memberships.role, [...SELLING_ROLES]),
              inArray(memberships.userId, [...active]),
            )
          : inArray(memberships.role, [...SELLING_ROLES]),
      ),
    )
    .orderBy(asc(users.name));

  const tBy = new Map(targets.map((x) => [x.userId, x]));
  const vBy = new Map(visits.map((x) => [x.userId, x.n]));
  const sBy = new Map(sold.map((x) => [x.userId!, x]));
  const eBy = new Map(earned.map((x) => [x.userId, big(x.amount)]));
  const rows = people
    .map((p) => {
      const tg = tBy.get(p.userId);
      const s = sBy.get(p.userId);
      return {
        userId: p.userId,
        name: p.name,
        role: p.role,
        me: p.userId === ctx.userId,
        target: tg ? { visits: tg.visits, bookings: tg.bookings, valuePaise: tg.valuePaise } : null,
        visits: vBy.get(p.userId) ?? 0,
        bookings: s?.n ?? 0,
        valuePaise: big(s?.value),
        commissionPaise: big(s?.commission),
        /** Null when the subject may not see this member's incentive. */
        incentivePaise:
          can(ctx, "incentive.manage") || p.userId === ctx.userId
            ? (eBy.get(p.userId) ?? 0n)
            : null,
      };
    })
    .sort((a, b) =>
      b.valuePaise === a.valuePaise
        ? b.bookings - a.bookings || a.name.localeCompare(b.name)
        : b.valuePaise > a.valuePaise
          ? 1
          : -1,
    );
  const sum = <K extends "visits" | "bookings">(k: K) => rows.reduce((n, r) => n + r[k], 0);
  return {
    month,
    rows,
    totals: {
      visits: sum("visits"),
      bookings: sum("bookings"),
      valuePaise: rows.reduce((n, r) => n + r.valuePaise, 0n),
      target: {
        visits: rows.reduce((n, r) => n + (r.target?.visits ?? 0), 0),
        bookings: rows.reduce((n, r) => n + (r.target?.bookings ?? 0), 0),
        valuePaise: rows.reduce((n, r) => n + (r.target?.valuePaise ?? 0n), 0n),
      },
    },
  };
}

// ---- Targets --------------------------------------------------------------------------------------

const count = (max: number) =>
  z.union([z.number(), z.string()]).transform((v, c) => {
    const n = typeof v === "number" ? v : Number(String(v).trim() || "0");
    if (!Number.isInteger(n) || n < 0 || n > max) {
      c.addIssue({ code: "custom", message: `Enter a whole number up to ${max}.` });
      return z.NEVER;
    }
    return n;
  });

export const targetInput = z.object({
  userId: z.uuid(),
  month: monthField,
  visits: count(1000),
  bookings: count(500),
  value: z
    .string()
    .trim()
    .max(30)
    .transform((v, c) => {
      if (!v) return 0n;
      const p = parseINR(v);
      if (p === null) {
        c.addIssue({ code: "custom", message: "Enter an amount like 5 Cr or 80 L." });
        return z.NEVER;
      }
      return p;
    }),
});

/** A member the subject may set targets for: active, in the firm and in their scope. */
async function memberInScope(tx: Tx, ctx: Subject, userId: string) {
  const [m] = await tx
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        targetScope(ctx, memberships.userId),
      ),
    )
    .limit(1);
  if (!m || !canHaveTargets(m.role)) throw new NotFoundError();
  return m;
}

export async function setTarget(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof targetInput>,
) {
  await memberInScope(tx, ctx, input.userId);
  const [before] = await tx
    .select()
    .from(salesTargets)
    .where(and(eq(salesTargets.userId, input.userId), eq(salesTargets.month, input.month)));
  const values = {
    visits: input.visits,
    bookings: input.bookings,
    valuePaise: input.value,
    setBy: ctx.userId,
  };
  if (before) await tx.update(salesTargets).set(values).where(eq(salesTargets.id, before.id));
  else
    await tx.insert(salesTargets).values({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      userId: input.userId,
      month: input.month,
      ...values,
    });
  const shape = (x: { visits: number; bookings: number; valuePaise: bigint } | undefined) =>
    x ? { visits: x.visits, bookings: x.bookings, valuePaise: x.valuePaise.toString() } : null;
  await record(tx, actor, {
    action: "target.set",
    entityType: "member",
    entityId: input.userId,
    before: { month: input.month, target: shape(before) },
    after: { month: input.month, target: shape({ ...values }) },
  });
  return { ok: true };
}

export const copyTargetsInput = z.object({ month: monthField });

/** Copy last month's targets to members in scope who have none for this month yet. */
export async function copyTargets(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof copyTargetsInput>,
) {
  const from = monthStart(prevMonth(input.month.slice(0, 7)))!;
  const last = await tx
    .select()
    .from(salesTargets)
    .where(and(eq(salesTargets.month, from), targetScope(ctx, salesTargets.userId)));
  const have = new Set(
    (
      await tx
        .select({ userId: salesTargets.userId })
        .from(salesTargets)
        .where(eq(salesTargets.month, input.month))
    ).map((x) => x.userId),
  );
  const active = new Set(
    (
      await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(eq(memberships.status, "active"))
    ).map((x) => x.userId),
  );
  const copy = last.filter((x) => !have.has(x.userId) && active.has(x.userId));
  if (copy.length)
    await tx.insert(salesTargets).values(
      copy.map((x) => ({
        id: uuidv7(),
        tenantId: ctx.tenantId,
        userId: x.userId,
        month: input.month,
        visits: x.visits,
        bookings: x.bookings,
        valuePaise: x.valuePaise,
        setBy: ctx.userId,
      })),
    );
  await record(tx, actor, {
    action: "target.copy",
    entityType: "member",
    entityId: null,
    after: { month: input.month, from, copied: copy.length },
  });
  return { copied: copy.length };
}

// ---- Incentive plan -------------------------------------------------------------------------------

export const planInput = z.object({
  enabled: z.boolean(),
  share: z
    .string()
    .trim()
    .transform((v, c) => {
      const b = parsePercent(v);
      if (b === null || b > 5000) {
        c.addIssue({ code: "custom", message: "Enter a share like 10 or 12.5 (up to 50 %)." });
        return z.NEVER;
      }
      return b;
    }),
  bonus: z
    .string()
    .trim()
    .max(30)
    .transform((v, c) => {
      if (!v) return 0n;
      const p = parseINR(v);
      if (p === null) {
        c.addIssue({ code: "custom", message: "Enter an amount like 25,000." });
        return z.NEVER;
      }
      return p;
    }),
});

export async function saveIncentivePlan(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof planInput>,
) {
  const before = await planOf(tx);
  const plan: IncentivePlan = {
    enabled: input.enabled,
    shareBps: input.share,
    bonusPaise: input.bonus.toString(),
  };
  await tx.update(tenantSettings).set({ incentivePlan: plan });
  await record(tx, actor, {
    action: "settings.update",
    entityType: "tenant_settings",
    entityId: actor.tenantId,
    before: { incentivePlan: before },
    after: { incentivePlan: plan },
  });
  return { ok: true };
}

// ---- Working out and paying incentives -------------------------------------------------------------

export const workOutInput = z.object({ month: monthField });

/**
 * Work out a month's incentives from the plan: a pending row per confirmed booking closed that month
 * (its owner gets the plan's share of the brokerage), and a bonus for each member who met their
 * booking-value target. Pending rows follow repricing; approved and paid rows are never changed.
 * Rows on bookings cancelled since, or bonuses no longer earned, are cancelled while still unpaid.
 */
export async function workOutIncentives(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof workOutInput>,
) {
  const plan = await planOf(tx);
  if (!plan.enabled)
    throw new ValidationError("Turn on the incentive plan first, then work out the month.");
  const start = input.month;
  const end = nextMonthStart(start);
  const closed = await tx
    .select({
      id: bookings.id,
      ownerId: bookings.ownerId,
      commissionPaise: bookings.commissionPaise,
    })
    .from(bookings)
    .where(
      and(
        confirmedBooking(),
        isNotNull(bookings.ownerId),
        gte(bookings.bookedOn, start),
        lt(bookings.bookedOn, end),
      ),
    );
  // This month's booking incentives, plus any these bookings already have under another month
  // (a booking date that was changed): one incentive per booking, wherever it sits.
  const closedIds = closed.map((b) => b.id);
  const existing = await tx
    .select()
    .from(incentives)
    .where(
      and(
        eq(incentives.kind, "booking"),
        closedIds.length
          ? or(eq(incentives.month, start), inArray(incentives.bookingId, closedIds))
          : eq(incentives.month, start),
      ),
    );
  const byBooking = new Map(existing.map((x) => [x.bookingId!, x]));
  let added = 0;
  let updated = 0;
  for (const b of closed) {
    const amount = (b.commissionPaise * BigInt(plan.shareBps)) / 10_000n;
    const row = byBooking.get(b.id);
    if (!row) {
      if (amount <= 0n) continue;
      await tx.insert(incentives).values({
        id: uuidv7(),
        tenantId: ctx.tenantId,
        userId: b.ownerId!,
        month: start,
        kind: "booking",
        bookingId: b.id,
        basePaise: b.commissionPaise,
        shareBps: plan.shareBps,
        amountPaise: amount,
      });
      added++;
    } else if (
      row.status === "pending" &&
      (row.amountPaise !== amount || row.userId !== b.ownerId || row.month !== start)
    ) {
      await tx
        .update(incentives)
        .set({
          month: start,
          userId: b.ownerId!,
          basePaise: b.commissionPaise,
          shareBps: plan.shareBps,
          amountPaise: amount,
        })
        .where(eq(incentives.id, row.id));
      updated++;
    } else if (row.status === "cancelled" && row.cancelReason === "booking_changed") {
      // The booking moved back into a month being worked out: its incentive is due again.
      await tx
        .update(incentives)
        .set({
          status: "pending",
          cancelReason: null,
          month: start,
          userId: b.ownerId!,
          basePaise: b.commissionPaise,
          shareBps: plan.shareBps,
          amountPaise: amount,
        })
        .where(eq(incentives.id, row.id));
      updated++;
    }
  }
  // Bookings no longer confirmed (cancelled, or moved out of the month) lose an unpaid incentive.
  const stillClosed = new Set(closed.map((b) => b.id));
  const dropped = existing.filter(
    (x) =>
      x.month === start &&
      !stillClosed.has(x.bookingId!) &&
      (x.status === "pending" || x.status === "approved"),
  );
  for (const d of dropped)
    await tx
      .update(incentives)
      .set({ status: "cancelled", cancelReason: "booking_changed" })
      .where(eq(incentives.id, d.id));

  // Target bonus.
  let bonuses = 0;
  const bonus = big(plan.bonusPaise);
  const targets = await tx
    .select()
    .from(salesTargets)
    .where(and(eq(salesTargets.month, start), sql`${salesTargets.valuePaise} > 0`));
  const value = new Map<string, bigint>();
  const valueRows = await tx
    .select({
      userId: bookings.ownerId,
      v: sql<string>`sum(${bookings.agreementValuePaise})::text`,
    })
    .from(bookings)
    .where(
      and(
        confirmedBooking(),
        isNotNull(bookings.ownerId),
        gte(bookings.bookedOn, start),
        lt(bookings.bookedOn, end),
      ),
    )
    .groupBy(bookings.ownerId);
  for (const v of valueRows) value.set(v.userId!, big(v.v));
  const bonusRows = await tx
    .select()
    .from(incentives)
    .where(and(eq(incentives.month, start), eq(incentives.kind, "bonus")));
  const bonusBy = new Map(bonusRows.map((x) => [x.userId, x]));
  for (const tg of targets) {
    const met = bonus > 0n && (value.get(tg.userId) ?? 0n) >= tg.valuePaise;
    const row = bonusBy.get(tg.userId);
    if (met && !row) {
      await tx.insert(incentives).values({
        id: uuidv7(),
        tenantId: ctx.tenantId,
        userId: tg.userId,
        month: start,
        kind: "bonus",
        basePaise: tg.valuePaise,
        amountPaise: bonus,
      });
      bonuses++;
    } else if (met && row?.status === "pending" && row.amountPaise !== bonus) {
      await tx.update(incentives).set({ amountPaise: bonus }).where(eq(incentives.id, row.id));
    } else if (!met && row && (row.status === "pending" || row.status === "approved")) {
      await tx
        .update(incentives)
        .set({ status: "cancelled", cancelReason: "target_not_met" })
        .where(eq(incentives.id, row.id));
    }
  }
  const result = { added, updated, cancelled: dropped.length, bonuses };
  await record(tx, actor, {
    action: "incentive.workout",
    entityType: "incentive",
    entityId: null,
    after: { month: start, shareBps: plan.shareBps, ...result },
  });
  return result;
}

async function getIncentive(tx: Tx, id: string) {
  const [row] = await tx.select().from(incentives).where(eq(incentives.id, id)).limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export const approveInput = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

/** Approve pending incentives (Accounts). The closing agent can't approve their own. */
export async function approveIncentives(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof approveInput>,
  now = new Date(),
) {
  let approved = 0;
  for (const id of input.ids) {
    const row = await getIncentive(tx, id);
    if (row.status !== "pending") continue;
    if (row.userId === ctx.userId)
      throw new ValidationError("Someone else has to approve your own incentive.");
    await tx
      .update(incentives)
      .set({ status: "approved", approvedBy: ctx.userId, approvedAt: now })
      .where(eq(incentives.id, row.id));
    await record(tx, actor, {
      action: "incentive.approve",
      entityType: "incentive",
      entityId: row.id,
      before: { status: row.status },
      after: { status: "approved", userId: row.userId, amountPaise: row.amountPaise.toString() },
    });
    approved++;
  }
  return { approved };
}

export const payInput = z.object({
  id: z.uuid(),
  paidOn: z.iso.date(),
  reference: z.string().trim().max(40).pipe(noAadhaar).optional(),
});

export async function payIncentive(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof payInput>,
  now = new Date(),
) {
  const row = await getIncentive(tx, input.id);
  if (row.status !== "approved") throw new ValidationError("Approve it before marking it paid.");
  if (input.paidOn > istDateKey(now)) throw new ValidationError("The date can't be in the future.");
  await tx
    .update(incentives)
    .set({ status: "paid", paidOn: input.paidOn, reference: input.reference || null })
    .where(eq(incentives.id, row.id));
  await record(tx, actor, {
    action: "incentive.pay",
    entityType: "incentive",
    entityId: row.id,
    before: { status: row.status },
    after: { status: "paid", paidOn: input.paidOn, amountPaise: row.amountPaise.toString() },
  });
  return { ok: true };
}

export const cancelIncentiveInput = z.object({
  id: z.uuid(),
  reason: z.string().trim().min(2, "Say why.").max(200).pipe(noAadhaar),
});

export async function cancelIncentive(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof cancelIncentiveInput>,
) {
  const row = await getIncentive(tx, input.id);
  if (row.status === "paid") throw new ValidationError("A paid incentive can't be cancelled.");
  if (row.status === "cancelled") return { ok: true };
  await tx
    .update(incentives)
    .set({ status: "cancelled", cancelReason: input.reason })
    .where(eq(incentives.id, row.id));
  await record(tx, actor, {
    action: "incentive.cancel",
    entityType: "incentive",
    entityId: row.id,
    before: { status: row.status },
    after: { status: "cancelled", reason: input.reason },
  });
  return { ok: true };
}

/** Cancelling a booking drops its unpaid incentive at once (a paid one is left for Accounts). */
export async function cancelBookingIncentive(tx: Tx, actor: AuditActor, bookingId: string) {
  const gone = await tx
    .update(incentives)
    .set({ status: "cancelled", cancelReason: "booking_cancelled" })
    .where(
      and(eq(incentives.bookingId, bookingId), inArray(incentives.status, ["pending", "approved"])),
    )
    .returning({ id: incentives.id });
  for (const g of gone)
    await record(tx, actor, {
      action: "incentive.cancel",
      entityType: "incentive",
      entityId: g.id,
      after: { status: "cancelled", reason: "booking_cancelled" },
    });
}

/** A month's incentive rows the subject may see, with what each is for. */
export async function incentiveRows(tx: Tx, ctx: Subject, month: string) {
  const start = monthStart(month);
  if (!start) throw new ValidationError("Pick a month.");
  const rows = await tx
    .select({
      id: incentives.id,
      userId: incentives.userId,
      name: users.name,
      kind: incentives.kind,
      bookingId: incentives.bookingId,
      basePaise: incentives.basePaise,
      shareBps: incentives.shareBps,
      amountPaise: incentives.amountPaise,
      status: incentives.status,
      paidOn: incentives.paidOn,
      reference: incentives.reference,
      cancelReason: incentives.cancelReason,
      bookingStage: bookings.stage,
      bookedOn: bookings.bookedOn,
      buyerName: contacts.name,
      projectName: projects.name,
      unitNumber: units.unitNumber,
    })
    .from(incentives)
    .innerJoin(users, eq(users.id, incentives.userId))
    .leftJoin(bookings, eq(bookings.id, incentives.bookingId))
    .leftJoin(leads, eq(leads.id, bookings.leadId))
    .leftJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(projects, eq(projects.id, bookings.projectId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .where(and(eq(incentives.month, start), incentiveScope(ctx, incentives.userId)))
    .orderBy(asc(users.name), asc(incentives.createdAt));
  return rows.map((r) => ({
    ...r,
    unit: [r.projectName, r.unitNumber].filter(Boolean).join(" · "),
    /** The booking was cancelled after the incentive was paid: Accounts recovers it by hand. */
    paidButCancelled: r.status === "paid" && r.bookingStage === "cancelled",
  }));
}
