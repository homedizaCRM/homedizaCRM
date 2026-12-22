/**
 * M27 lead scores: events re-score at once, the sweep scores the rest and cools quiet leads, the
 * owner is told once when a hot lead goes cold, closed leads lose their score, and the lists keep to
 * the reader's scope.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { scoreSweep } from "@/server/domain/lead-scores";
import { registry } from "@/server/ops/registry";
import type { LeadScoreData, TodayScoresData } from "@/server/queries/lead-scores";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "scores-test" };
const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const rows = (sql: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);
const scoreRow = async (leadId: string) =>
  (
    await rows(
      "select score, band, cooled_at, cooled_notified_at from lead_scores where lead_id = $1",
      [leadId],
    )
  )[0];

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;

beforeAll(async () => {
  t = await buildTenant("Scores");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
});

describe("scoring", () => {
  it("scores every open lead in the sweep", async () => {
    await withTenant({ tenantId: t.tenantId }, (tx) =>
      tx.execute("update lead_scores set scored_at = now() - interval '1 day'"),
    );
    const r = await scoreSweep(t.tenantId);
    expect(r.scored).toBeGreaterThanOrEqual(2);
    expect(await scoreRow(t.leadId2)).toBeTruthy();
  });

  it("re-scores at once when a call is logged, with the reason", async () => {
    const before = Number((await scoreRow(t.leadId))!.score);
    await call("calls.log", agent, { leadId: t.leadId, outcome: "interested" });
    const after = Number((await scoreRow(t.leadId))!.score);
    expect(after).toBeGreaterThan(before - 1);
    const d = await call<LeadScoreData>("scores.forLead", agent, { leadId: t.leadId });
    expect(d.score?.factors.map((f) => f.key)).toContain("call_interested");
  });

  it("puts hottest first in the lead list and filters by band", async () => {
    await rows("update lead_scores set score = 95, band = 'hot' where lead_id = $1", [t.leadId2]);
    const list = await call<{ items: { id: string; score: number | null }[] }>(
      "leads.list",
      owner,
      { sort: "score" },
    );
    expect(list.items[0]!.id).toBe(t.leadId2);
    const hot = await call<{ items: { id: string }[] }>("leads.list", owner, { band: "hot" });
    expect(hot.items.map((i) => i.id)).toContain(t.leadId2);
    const cold = await call<{ items: { id: string }[] }>("leads.list", owner, { band: "cold" });
    expect(cold.items.map((i) => i.id)).not.toContain(t.leadId2);
  });
});

describe("going cold", () => {
  it("cools a quiet hot lead, tells its owner once, and lists it for managers", async () => {
    await rows(
      "update lead_scores set score = 90, band = 'hot', cooled_at = null, cooled_notified_at = null, scored_at = now() - interval '1 day' where lead_id = $1",
      [t.leadId2],
    );
    await rows(
      "update leads set last_activity_at = now() - interval '70 days', tags = '{}' where id = $1",
      [t.leadId2],
    );
    await rows("delete from activities where lead_id = $1", [t.leadId2]);
    await rows("delete from site_visits where lead_id = $1", [t.leadId2]);
    await rows("delete from quotes where lead_id = $1", [t.leadId2]);
    const r = await scoreSweep(t.tenantId);
    expect(r.cooled).toBeGreaterThanOrEqual(1);
    const s = await scoreRow(t.leadId2);
    expect(s!.band).not.toBe("hot");
    expect(s!.cooled_at).not.toBeNull();
    const n = await rows(
      "select user_id from notifications where tenant_id = $1 and kind = 'lead_cooled' and lead_id = $2",
      [t.tenantId, t.leadId2],
    );
    expect(n.length).toBe(1);
    // Once per cooling.
    await rows("update lead_scores set scored_at = now() - interval '1 day' where lead_id = $1", [
      t.leadId2,
    ]);
    await scoreSweep(t.tenantId);
    const again = await rows(
      "select 1 from notifications where tenant_id = $1 and kind = 'lead_cooled' and lead_id = $2",
      [t.tenantId, t.leadId2],
    );
    expect(again.length).toBe(1);
    const today = await call<TodayScoresData>("scores.today", owner, {});
    expect(today.team).toBe(true);
    expect(today.wentCold.map((w) => w.leadId)).toContain(t.leadId2);
  });

  it("keeps the went-cold list to the reader's scope", async () => {
    // A user with only their own leads, who owns neither lead.
    await rows("delete from team_members where tenant_id = $1 and user_id = $2", [
      t.tenantId,
      t.agentUserId,
    ]);
    await rows("delete from user_grants where tenant_id = $1 and user_id = $2", [
      t.tenantId,
      t.agentUserId,
    ]);
    const [l2] = await rows("select owner_id from leads where id = $1", [t.leadId2]);
    if (l2!.owner_id === t.agentUserId) return;
    const narrow = (await loadTenantContext(
      t.tenantId,
      { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s2" },
      meta,
    ))!;
    const today = await call<TodayScoresData>("scores.today", narrow, {});
    expect(today.wentCold.map((w) => w.leadId)).not.toContain(t.leadId2);
    expect(today.callFirst.every((c) => c.leadId !== t.leadId2)).toBe(true);
  });
});

describe("closed leads", () => {
  it("lose their score", async () => {
    const [lost] = await rows(
      "select s.id from pipeline_stages s join leads l on l.pipeline_id = s.pipeline_id where l.id = $1 and s.category = 'lost' limit 1",
      [t.leadId2],
    );
    await rows("update leads set stage_id = $1 where id = $2", [lost!.id, t.leadId2]);
    await scoreSweep(t.tenantId);
    expect(await scoreRow(t.leadId2)).toBeUndefined();
  });
});
