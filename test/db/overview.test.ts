/**
 * M40 owner dashboard: firm-wide viewers only; month-to-date vs the same days last month; open
 * pipeline by stage; buyer payments overdue and due soon; partner payouts, referral rewards and
 * incentives owed (each behind its own permission); warnings that match the lists they link to;
 * the team table.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { bookingPayments, bookings, leads, siteVisits, tasks } from "@/server/db/schema";
import { ensureDefaultPipeline, insertContact } from "@/server/domain/leads";
import { registry } from "@/server/ops/registry";
import type { OverviewData } from "@/server/queries/overview";
import { istDateKey } from "@/lib/ist";
import { monthToDate } from "@/lib/overview";
import { lastMonths } from "@/server/domain/overview";
import { uuidv7 } from "@/lib/uuid";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "overview-test" };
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
const DAY = 86_400_000;
let k = 0;
const digits = () => String(20_000_000 + Math.floor(Math.random() * 70_000_000) + k++).slice(0, 8);

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let before: OverviewData;

beforeAll(async () => {
  t = await buildTenant("Overview");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  before = await call<OverviewData>("overview.firm", owner, {});
  const now = Date.now();
  const today = istDateKey(new Date());
  await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const p = await ensureDefaultPipeline(tx, t.tenantId);
    const open = p.stages.find((s) => s.category === "open")!;
    const add = async (o: { waiting?: boolean; overdueTask?: boolean; owner?: string }) => {
      const contactId = await insertContact(tx, t.tenantId, t.ownerUserId, {
        name: `Overview Buyer ${k}`,
        phone: `+9195${digits()}`,
        altPhone: null,
        email: null,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      const id = uuidv7();
      await tx.insert(leads).values({
        id,
        tenantId: t.tenantId,
        contactId,
        pipelineId: p.id,
        stageId: open.id,
        ownerId: o.owner ?? t.agentUserId,
        createdBy: t.ownerUserId,
        source: "website",
        budgetMaxPaise: 1_00_00_000_00n,
        firstResponseDueAt: new Date(now - 30 * 60_000),
        firstRespondedAt: o.waiting ? null : new Date(now - 40 * 60_000),
      });
      if (o.overdueTask)
        await tx.insert(tasks).values({
          id: uuidv7(),
          tenantId: t.tenantId,
          leadId: id,
          assigneeId: o.owner ?? t.agentUserId,
          createdBy: t.ownerUserId,
          title: "Call back",
          dueAt: new Date(now - 2 * DAY),
        });
      return id;
    };
    await add({ waiting: true });
    await add({ waiting: true, overdueTask: true });
    const booked = await add({});
    await tx.insert(siteVisits).values({
      id: uuidv7(),
      tenantId: t.tenantId,
      leadId: booked,
      agentId: t.agentUserId,
      scheduledAt: new Date(now - 60 * 60_000),
      status: "done",
      feedback: "Liked the view",
    });
    const bookingId = uuidv7();
    await tx.insert(bookings).values({
      id: bookingId,
      tenantId: t.tenantId,
      leadId: booked,
      ownerId: t.agentUserId,
      bookedOn: today,
      agreementValuePaise: 90_00_000_00n,
      commissionPaise: 1_80_000_00n,
      stage: "booked",
      createdBy: t.ownerUserId,
    });
    const day = (n: number) => istDateKey(new Date(now + n * DAY));
    await tx.insert(bookingPayments).values([
      {
        id: uuidv7(),
        tenantId: t.tenantId,
        bookingId,
        label: "Booking amount",
        dueOn: day(-3),
        amountPaise: 5_00_000_00n,
        receivedPaise: 1_00_000_00n,
      },
      {
        id: uuidv7(),
        tenantId: t.tenantId,
        bookingId,
        label: "Agreement",
        dueOn: day(3),
        amountPaise: 10_00_000_00n,
        receivedPaise: 0n,
      },
    ]);
  });
});

describe("M40 owner dashboard", () => {
  it("is for people who see every lead", async () => {
    // The fixture agent has lead.read.all but not report.read.
    expect(await err(call("overview.firm", agent, {}))).toBe("forbidden");
    const manager = {
      ...agent,
      permissions: new Set(
        [...agent.permissions, "report.read"].filter((p) => p !== "lead.read.all"),
      ),
    } as TenantContext;
    expect(await err(call("overview.firm", manager, {}))).toBe("forbidden");
  });

  it("counts this month so far and the pipeline", async () => {
    const d = await call<OverviewData>("overview.firm", owner, {});
    expect(d.thisMonth.newLeads - before.thisMonth.newLeads).toBe(3);
    expect(d.thisMonth.visitsDone! - before.thisMonth.visitsDone!).toBe(1);
    expect(d.thisMonth.bookings! - before.thisMonth.bookings!).toBe(1);
    expect(BigInt(d.thisMonth.valuePaise!) - BigInt(before.thisMonth.valuePaise!)).toBe(
      90_00_000_00n,
    );
    expect(BigInt(d.thisMonth.brokeragePaise!) - BigInt(before.thisMonth.brokeragePaise!)).toBe(
      1_80_000_00n,
    );
    expect(d.pipeline.openLeads - before.pipeline.openLeads).toBe(3);
    expect(BigInt(d.pipeline.budgetPaise) - BigInt(before.pipeline.budgetPaise)).toBe(
      3n * 1_00_00_000_00n,
    );
    expect(d.pipeline.stages.reduce((a, s) => a + s.n, 0)).toBe(d.pipeline.openLeads);
  });

  it("shows buyer payments overdue and due this week", async () => {
    const d = await call<OverviewData>("overview.firm", owner, {});
    const b = d.moneyIn.buyerPayments!;
    const b0 = before.moneyIn.buyerPayments!;
    expect(BigInt(b.overdue.amountPaise) - BigInt(b0.overdue.amountPaise)).toBe(4_00_000_00n);
    expect(b.overdue.n - b0.overdue.n).toBe(1);
    expect(BigInt(b.dueSoon.amountPaise) - BigInt(b0.dueSoon.amountPaise)).toBe(10_00_000_00n);
    expect(d.moneyIn.brokerage).not.toBeNull();
    expect(d.moneyOut.referralRewards).not.toBeNull();
    expect(d.moneyOut.partnerPayouts).not.toBeNull();
  });

  it("raises warnings that match the lead lists they link to", async () => {
    const d = await call<OverviewData>("overview.firm", owner, {});
    const w = (x: OverviewData, key: string) => x.warnings.find((v) => v.key === key)!.n;
    expect(w(d, "waiting") - w(before, "waiting")).toBe(2);
    expect(w(d, "overdueTasks") - w(before, "overdueTasks")).toBe(1);
    const list = (await call("leads.list", owner, { view: "waiting" })) as { total: number };
    expect(list.total).toBe(w(d, "waiting"));
    const overdue = (await call("leads.list", owner, { followup: "overdue" })) as {
      total: number;
    };
    expect(overdue.total).toBe(w(d, "overdueTasks"));
  });

  it("lists each salesperson's month", async () => {
    const d = await call<OverviewData>("overview.firm", owner, {});
    const a = d.team.find((p) => p.userId === t.agentUserId)!;
    const a0 = before.team.find((p) => p.userId === t.agentUserId)!;
    expect(a.openLeads - a0.openLeads).toBe(3);
    expect(a.waiting - a0.waiting).toBe(2);
    expect(a.overdueTasks - a0.overdueTasks).toBe(1);
    expect(a.bookings! - a0.bookings!).toBe(1);
    expect(a.visitsDone! - a0.visitsDone!).toBe(1);
  });

  it("hides money blocks the viewer has no permission for", async () => {
    const noMoney = {
      ...owner,
      permissions: new Set(
        [...owner.permissions].filter(
          (p) =>
            !["booking.read", "invoice.read", "channel.payout", "referral.payout"].includes(p) &&
            p !== "incentive.manage",
        ),
      ),
    } as TenantContext;
    const d = await call<OverviewData>("overview.firm", noMoney, {});
    expect(d.moneyIn).toEqual({ buyerPayments: null, brokerage: null });
    expect(d.moneyOut).toEqual({
      partnerPayouts: null,
      referralRewards: null,
      staffIncentives: null,
    });
    expect(d.thisMonth.bookings).toBeNull();
    expect(d.team.every((p) => p.bookings === null && p.valuePaise === null)).toBe(true);
  });

  it("compares with the same days of last month", () => {
    expect(monthToDate("2026-12-23")).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-24",
      prevFrom: "2026-11-01",
      prevTo: "2026-11-24",
    });
    // 31 March compares with all of February; January with December of the year before.
    expect(monthToDate("2027-03-31")).toMatchObject({
      prevFrom: "2027-02-01",
      prevTo: "2027-03-01",
    });
    expect(monthToDate("2027-01-05")).toMatchObject({
      prevFrom: "2026-12-01",
      prevTo: "2026-12-06",
    });
  });
  it("gives the charts 12 months, daily leads and a 90-day funnel", async () => {
    const d = await call<OverviewData>("overview.firm", owner, {});
    const tr = d.trends;
    expect(tr.monthly).toHaveLength(12);
    const cur = tr.monthly.at(-1)!;
    expect(cur.month).toBe(d.month);
    expect(cur.leads).toBe(d.thisMonth.newLeads);
    expect(cur.bookings).toBe(d.thisMonth.bookings);
    expect(cur.valuePaise).toBe(d.thisMonth.valuePaise);
    expect(tr.daily.thisMonth).toHaveLength(d.day);
    expect(tr.daily.thisMonth.reduce((a, v) => a + v, 0)).toBe(d.thisMonth.newLeads);
    expect(tr.funnel.leads).toBeGreaterThanOrEqual(3);
    expect(tr.funnel.booked! - (before.trends.funnel.booked ?? 0)).toBe(1);
    expect(tr.sources.reduce((a, s) => a + s.leads, 0)).toBe(tr.funnel.leads);
    expect(lastMonths("2027-02", 3)).toEqual(["2026-12", "2027-01", "2027-02"]);
  });
});
