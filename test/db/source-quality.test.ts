/**
 * M39 lead source quality: per source, leads in the period, reached (and on time), median first
 * call, visited, booked, lost and why; ad spend per booking only for firm-wide viewers; an agent
 * sees only their own leads; insights call out the best and the weak sources; the CSV download
 * needs export.run, is watermarked and audited.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/reports/sources/route";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { bookings, leads, siteVisits } from "@/server/db/schema";
import { ensureDefaultPipeline, insertContact } from "@/server/domain/leads";
import { insightsFor, type SourceLine } from "@/server/domain/source-quality";
import { registry } from "@/server/ops/registry";
import type { SourceQualityData } from "@/server/queries/source-quality";
import { minutesLabel } from "@/lib/source-quality";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "sources-test" };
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
const month = new Date().toISOString().slice(0, 7);
let n = 0;
const digits = () => String(10_000_000 + Math.floor(Math.random() * 80_000_000) + n++).slice(0, 8);

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;

beforeAll(async () => {
  t = await buildTenant("Sources");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const p = await ensureDefaultPipeline(tx, t.tenantId);
    const open = p.stages.find((s) => s.category === "open")!;
    const lost = p.stages.find((s) => s.category === "lost")!;
    const now = Date.now();
    const add = async (
      source: "missed_call" | "cold_call",
      o: {
        calledAfterMin?: number;
        visited?: boolean;
        booked?: boolean;
        lostReason?: "unreachable" | "budget";
        ownerId?: string;
        subSource?: string;
      },
    ) => {
      const contactId = await insertContact(tx, t.tenantId, t.ownerUserId, {
        name: `Source Buyer ${n}`,
        phone: `+9196${digits()}`,
        altPhone: null,
        email: null,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      const leadId = uuidv7();
      const created = new Date(now - 60 * 60_000);
      await tx.insert(leads).values({
        id: leadId,
        tenantId: t.tenantId,
        contactId,
        pipelineId: p.id,
        stageId: o.lostReason ? lost.id : open.id,
        lostReasonCode: o.lostReason ?? null,
        ownerId: o.ownerId ?? t.ownerUserId,
        createdBy: t.ownerUserId,
        source,
        subSource: o.subSource ?? null,
        createdAt: created,
        firstResponseDueAt: new Date(created.getTime() + 15 * 60_000),
        firstRespondedAt:
          o.calledAfterMin === undefined
            ? null
            : new Date(created.getTime() + o.calledAfterMin * 60_000),
      });
      if (o.visited)
        await tx.insert(siteVisits).values({
          id: uuidv7(),
          tenantId: t.tenantId,
          leadId,
          agentId: t.ownerUserId,
          scheduledAt: new Date(now - 30 * 60_000),
          status: "done",
        });
      if (o.booked)
        await tx.insert(bookings).values({
          id: uuidv7(),
          tenantId: t.tenantId,
          leadId,
          bookedOn: new Date().toISOString().slice(0, 10),
          agreementValuePaise: 85_00_000_00n,
          commissionPaise: 1_70_000_00n,
          stage: "booked",
          createdBy: t.ownerUserId,
        });
      return leadId;
    };
    // Missed calls: 5 leads, all called quickly, 3 visited, 2 booked (one is the agent's).
    await add("missed_call", {
      calledAfterMin: 5,
      visited: true,
      booked: true,
      subSource: "IVR 1",
    });
    await add("missed_call", {
      calledAfterMin: 10,
      visited: true,
      booked: true,
      ownerId: t.agentUserId,
    });
    await add("missed_call", { calledAfterMin: 12, visited: true });
    await add("missed_call", { calledAfterMin: 8 });
    await add("missed_call", { calledAfterMin: 20, lostReason: "budget" });
    // Cold calls: 5 leads, slow, 2 never reached and lost as unreachable, no bookings.
    await add("cold_call", { calledAfterMin: 50 });
    await add("cold_call", { calledAfterMin: 45 });
    await add("cold_call", { calledAfterMin: 60 });
    await add("cold_call", { lostReason: "unreachable" });
    await add("cold_call", { lostReason: "unreachable", ownerId: t.agentUserId });
  });
  await call("adspend.set", owner, { month, source: "cold_call", amount: "40000" });
  await call("adspend.set", owner, { month, source: "missed_call", amount: "10000" });
});

describe("M39 lead source quality", () => {
  it("counts reach, speed, visits, bookings and losses per source", async () => {
    const d = await call<SourceQualityData>("reports.sources", owner, { period: "month" });
    const mc = d.sources.find((s) => s.source === "missed_call")!;
    expect(mc).toMatchObject({ leads: 5, reached: 5, onTime: 4, visited: 3, booked: 2, lost: 1 });
    expect(mc.withSla).toBe(5);
    expect(mc.medianMinutes).toBeCloseTo(10, 0);
    expect(mc.topLostReason).toBe("budget");
    expect(BigInt(mc.valuePaise)).toBe(2n * 85_00_000_00n);
    expect(mc.lines.find((l) => l.label === "IVR 1")?.leads).toBe(1);

    const cc = d.sources.find((s) => s.source === "cold_call")!;
    expect(cc).toMatchObject({ leads: 5, reached: 3, booked: 0, lost: 2, unreachable: 2 });
    expect(cc.medianMinutes).toBeCloseTo(50, 0);
    expect(cc.topLostReason).toBe("unreachable");
    // Sorted with the source that booked most first.
    expect(d.sources.indexOf(mc)).toBeLessThan(d.sources.indexOf(cc));
  });

  it("shows ad spend to firm-wide viewers only", async () => {
    const d = await call<SourceQualityData>("reports.sources", owner, { period: "month" });
    expect(d.can.money).toBe(true);
    expect(d.sources.find((s) => s.source === "cold_call")!.spendPaise).toBe("4000000");
    expect(d.sources.find((s) => s.source === "missed_call")!.spendPaise).toBe("1000000");
    const keys = d.insights.map((i) => `${i.key}:${i.source}`);
    expect(keys).toContain("best:missed_call");
    expect(keys).toContain("cheapest:missed_call");
    expect(keys).toContain("spendNoBookings:cold_call");
    expect(keys).toContain("unreachable:cold_call");
  });

  it("limits an agent to their own leads, with no money", async () => {
    // Agents can't open Reports by default; a firm can grant it in Settings → Roles.
    expect(await err(call("reports.sources", agent, { period: "month" }))).toBe("forbidden");
    const granted = {
      ...agent,
      // The shared fixture grants this agent lead.read.all; take it away for a normal agent.
      permissions: new Set(
        [...agent.permissions, "report.read"].filter(
          (p) => p !== "lead.read.all" && p !== "lead.read.team",
        ),
      ),
    } as TenantContext;
    const d = await call<SourceQualityData>("reports.sources", granted, { period: "month" });
    expect(d.can.money).toBe(false);
    expect(d.total.spendPaise).toBeNull();
    const mc = d.sources.find((s) => s.source === "missed_call")!;
    expect(mc).toMatchObject({ leads: 1, booked: 1 });
    expect(mc.spendPaise).toBeNull();
    expect(d.sources.find((s) => s.source === "cold_call")).toMatchObject({ leads: 1, lost: 1 });
    expect(d.insights.some((i) => i.key === "cheapest" || i.key === "spendNoBookings")).toBe(false);
  });

  it("rejects a bad period", async () => {
    expect(await err(call("reports.sources", owner, { period: "decade" }))).toBe("validation");
  });

  it("needs enough leads before calling a source good or slow", () => {
    const line = (o: Partial<SourceLine>): SourceLine => ({
      source: "website",
      label: "",
      leads: 0,
      reached: 0,
      onTime: 0,
      withSla: 0,
      medianMinutes: null,
      visited: 0,
      booked: 0,
      lost: 0,
      unreachable: 0,
      topLostReason: null,
      valuePaise: "0",
      brokeragePaise: "0",
      spendPaise: null,
      ...o,
    });
    // 2 leads, both booked: too few to call it the best.
    expect(insightsFor([line({ leads: 2, reached: 2, booked: 2 })], 15)).toEqual([]);
    // Slow: median over twice the 15-minute target, with 5 reached.
    expect(
      insightsFor([line({ leads: 6, reached: 5, medianMinutes: 31 })], 15).map((i) => i.key),
    ).toEqual(["slow"]);
    expect(insightsFor([line({ leads: 6, reached: 5, medianMinutes: 30 })], 15)).toEqual([]);
    // Many leads, nothing booked, no spend.
    expect(insightsFor([line({ leads: 12, reached: 2 })], 15)[0]).toMatchObject({
      key: "manyNoBookings",
      value: 12,
    });
    expect(minutesLabel(45)).toBe("45 min");
    expect(minutesLabel(130)).toBe("2 h 10 min");
    expect(minutesLabel(60 * 24 * 2 + 60 * 4)).toBe("2 d 4 h");
    expect(minutesLabel(null)).toBe("—");
  });

  it("downloads a watermarked CSV, audited, only with export rights", async () => {
    const noRun = {
      ...owner,
      permissions: new Set([...owner.permissions].filter((p) => p !== "export.run")),
    } as TenantContext;
    expect(await err(call("reports.sourcesExport", noRun, { period: "month" }))).toBe("forbidden");
    const text = await call<string>("reports.sourcesExport", owner, { period: "month" });
    expect(text).toContain("Lead sources");
    expect(text).toContain("Missed call");
    expect(text).toContain("Confidential");
    expect(text).not.toMatch(/\+91\d{10}/);
    const rows = await asAdmin(
      async (c) =>
        (
          await c.query(
            "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'export.run' AND after->>'report' = 'lead_sources'",
            [t.tenantId],
          )
        ).rows,
    );
    expect(rows).toHaveLength(1);
  });
});
