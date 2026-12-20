/**
 * M23 team targets and incentives: who sets and sees targets, progress from visits and bookings,
 * working out incentives from the plan, approval (never one's own), payment, and booking cancels.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { registry } from "@/server/ops/registry";
import type { IncentivesData, TeamBoardData } from "@/server/queries/targets";
import { monthStart, nextMonthStart, pct, prevMonth } from "@/lib/targets";
import { formatMonth } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "targets-test" };
const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const err = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
};
const rows = (sql: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
// The fixture booking is the owner's, booked on 1 Oct 2026 with ₹50 L value and ₹1,00,000 brokerage.
const OCT = "2026-10";

beforeAll(async () => {
  t = await buildTenant("Target");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
});

describe("month helpers", () => {
  it("move between months and work out progress", () => {
    expect(monthStart("2026-12")).toBe("2026-12-01");
    expect(monthStart("2026-13")).toBeNull();
    expect(nextMonthStart("2026-12-01")).toBe("2027-01-01");
    expect(prevMonth("2027-01")).toBe("2026-12");
    expect(pct(3, 4)).toBe(75);
    expect(pct(3, 0)).toBeNull();
    expect(formatMonth("2026-12")).toBe("December 2026");
  });
});

describe("targets", () => {
  it("are set by target managers for members in their scope, and audited", async () => {
    const input = { userId: t.agentUserId, month: OCT, visits: "12", bookings: 2, value: "3 Cr" };
    expect(await err(call("targets.set", agent, input))).toBe("forbidden");
    expect(await err(call("targets.set", owner, { ...input, month: "2026-1" }))).toBe("validation");
    expect(await err(call("targets.set", owner, { ...input, userId: uuidv7() }))).toBe("not_found");
    await call("targets.set", owner, input);
    await call("targets.set", owner, { ...input, userId: t.ownerUserId, value: "4 Cr" });
    const [a] = await rows(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'target.set'",
      [t.tenantId],
    );
    expect(a!.n).toBe(2);
  });

  it("show progress from confirmed bookings; others' incentives stay hidden", async () => {
    const board = await call<TeamBoardData>("targets.board", owner, { month: OCT });
    const me = board.rows.find((r) => r.userId === t.ownerUserId)!;
    expect(me.bookings).toBe(1);
    expect(me.valuePaise).toBe(5_000_000_00n);
    expect(me.target?.valuePaise).toBe(4_00_00_000_00n);
    // The agent sees their team, but only their own incentive.
    const mine = await call<TeamBoardData>("targets.board", agent, { month: OCT });
    const self = mine.rows.find((r) => r.userId === t.agentUserId)!;
    expect(self.target?.visits).toBe(12);
    expect(self.incentivePaise).toBe(0n);
    expect(mine.rows.filter((r) => !r.me).every((r) => r.incentivePaise === null)).toBe(true);
    expect(mine.can.setTargets).toBe(false);
  });

  it("copy last month's targets to members without one", async () => {
    const r = await call<{ copied: number }>("targets.copy", owner, { month: "2026-11" });
    expect(r.copied).toBe(2);
    expect(
      (await call<{ copied: number }>("targets.copy", owner, { month: "2026-11" })).copied,
    ).toBe(0);
  });
});

describe("incentives", () => {
  it("need the plan on, then follow it; working out twice changes nothing", async () => {
    expect(await err(call("incentives.workOut", owner, { month: OCT }))).toBe("validation");
    expect(
      await err(call("incentives.plan", agent, { enabled: true, share: "10", bonus: "" })),
    ).toBe("forbidden");
    expect(
      await err(call("incentives.plan", owner, { enabled: true, share: "80", bonus: "" })),
    ).toBe("validation");
    await call("incentives.plan", owner, { enabled: true, share: "10", bonus: "25,000" });
    // The fixture's waiting incentive on this booking (another month) moves here and is repriced.
    const first = await call<Record<string, number>>("incentives.workOut", owner, { month: OCT });
    expect(first).toMatchObject({ added: 0, updated: 1, bonuses: 0 });
    const again = await call<Record<string, number>>("incentives.workOut", owner, { month: OCT });
    expect(again).toMatchObject({ added: 0, updated: 0, cancelled: 0, bonuses: 0 });
    const list = await call<IncentivesData>("incentives.list", owner, { month: OCT });
    const row = list.rows.find((r) => r.kind === "booking")!;
    expect(row).toMatchObject({ userId: t.ownerUserId, status: "pending", shareBps: 1000 });
    expect(row.amountPaise).toBe(1_000_000n);
  });

  it("pay a bonus when the value target is met", async () => {
    await call("targets.set", owner, {
      userId: t.ownerUserId,
      month: OCT,
      visits: 0,
      bookings: 1,
      value: "50 L",
    });
    const r = await call<Record<string, number>>("incentives.workOut", owner, { month: OCT });
    expect(r.bonuses).toBe(1);
    await call("targets.set", owner, {
      userId: t.ownerUserId,
      month: OCT,
      visits: 0,
      bookings: 1,
      value: "60 L",
    });
    expect(
      (await call<Record<string, number>>("incentives.workOut", owner, { month: OCT })).bonuses,
    ).toBe(0);
    const [b] = await rows(
      "SELECT status, cancel_reason FROM incentives WHERE tenant_id = $1 AND kind = 'bonus'",
      [t.tenantId],
    );
    expect(b).toMatchObject({ status: "cancelled", cancel_reason: "target_not_met" });
  });

  it("are approved by someone else, then paid; an agent sees only their own", async () => {
    const list = await call<IncentivesData>("incentives.list", owner, { month: OCT });
    const id = list.rows.find((r) => r.kind === "booking")!.id;
    expect(await err(call("incentives.approve", agent, { ids: [id] }))).toBe("forbidden");
    // The owner closed this booking, so they can't approve their own incentive.
    expect(await err(call("incentives.approve", owner, { ids: [id] }))).toBe("validation");
    expect(
      await err(call("incentives.pay", owner, { id, paidOn: "2026-11-05", reference: "Salary" })),
    ).toBe("validation");
    await rows("UPDATE incentives SET user_id = $1 WHERE id = $2", [t.agentUserId, id]);
    await call("incentives.approve", owner, { ids: [id] });
    expect(await err(call("incentives.pay", owner, { id, paidOn: "2099-01-01" }))).toBe(
      "validation",
    );
    await call("incentives.pay", owner, { id, paidOn: "2026-11-05", reference: "Salary Nov" });
    expect(await err(call("incentives.cancel", owner, { id, reason: "Mistake" }))).toBe(
      "validation",
    );
    const mine = await call<IncentivesData>("incentives.list", agent, { month: OCT });
    expect(mine.rows.map((r) => r.id)).toEqual([id]);
    expect(mine.rows[0]!.status).toBe("paid");
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action IN ('incentive.approve', 'incentive.pay')",
      [t.tenantId],
    );
    expect(n!.n).toBe(2);
  });

  it("cancelling a booking drops a waiting incentive; a paid one is flagged", async () => {
    await rows("DELETE FROM invoice_payments WHERE tenant_id = $1", [t.tenantId]);
    await rows("DELETE FROM invoices WHERE tenant_id = $1 AND status = 'draft'", [t.tenantId]);
    await rows(
      "UPDATE invoices SET status = 'cancelled', cancelled_at = now() WHERE tenant_id = $1",
      [t.tenantId],
    );
    await call("bookings.cancel", owner, { bookingId: t.bookingId, reason: "Buyer backed out" });
    const list = await call<IncentivesData>("incentives.list", owner, { month: OCT });
    const row = list.rows.find((r) => r.kind === "booking")!;
    expect(row.status).toBe("paid");
    expect(row.paidButCancelled).toBe(true);
    // A waiting one on the cancelled booking would have been cancelled at once.
    await rows("UPDATE incentives SET status = 'pending', paid_on = NULL WHERE id = $1", [row.id]);
    await call("incentives.workOut", owner, { month: OCT });
    const [r] = await rows("SELECT status, cancel_reason FROM incentives WHERE id = $1", [row.id]);
    expect(r).toMatchObject({ status: "cancelled", cancel_reason: "booking_changed" });
  });
});
