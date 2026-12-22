/**
 * M36 win-back: lost leads come back after the firm's number of days unless their reason is
 * skipped or someone already decided; reopen puts the lead back in play with a call-back; a
 * WhatsApp check-in, snooze or drop keeps it off the list; a new loss starts afresh; agents see
 * only their own; everything is audited.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { registry } from "@/server/ops/registry";
import type { WinbackData } from "@/server/queries/winback";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const rows = (q: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(q, args)).rows as Record<string, unknown>[]);

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let lostStage: string;
const L: Record<string, string> = {};

/** A lead lost `days` ago with a reason, owned by `ownerId` (the agent by default). */
async function lost(key: string, days: number, reason: string | null, ownerId?: string) {
  const [l] = await rows(
    `INSERT INTO leads (id, tenant_id, contact_id, pipeline_id, stage_id, owner_id, closed_at, lost_reason_code)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now() - ($6 || ' days')::interval, $7)
     RETURNING id`,
    [
      t.tenantId,
      t.contactId,
      t.pipelineId,
      lostStage,
      ownerId ?? t.agentUserId,
      String(days),
      reason,
    ],
  );
  L[key] = String(l!.id);
}
const listed = async (ctx = owner) =>
  (await call<WinbackData>("winback.list", ctx, {})).items.map((i) => i.id);

beforeAll(async () => {
  t = await buildTenant("Winback");
  other = await buildTenant("WinbackOther");
  owner = t.ownerCtx;
  // The fixture gives its agent lead.read.all; this test needs the default own + team scope.
  await rows("DELETE FROM user_grants WHERE tenant_id = $1 AND user_id = $2", [
    t.tenantId,
    t.agentUserId,
  ]);
  const [a] = await rows("SELECT email FROM users WHERE id = $1", [t.agentUserId]);
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Winback Agent", email: String(a!.email), sessionId: "s" },
    { ip: "127.0.0.1", userAgent: "vitest", requestId: "winback" },
  ))!;
  const [s] = await rows(
    "SELECT id FROM pipeline_stages WHERE pipeline_id = $1 AND category = 'lost' LIMIT 1",
    [t.pipelineId],
  );
  lostStage = String(s!.id);
  await lost("due", 100, "budget");
  await lost("fresh", 10, "budget");
  await lost("forty", 40, "loan");
  await lost("elsewhere", 120, "bought_elsewhere");
  await lost("ancient", 800, "budget");
  await lost("noReason", 95, null);
  // Owned by someone outside the agent's team (the firm's channel partner member).
  const [p] = await rows(
    "SELECT user_id FROM memberships WHERE tenant_id = $1 AND role = 'channel_partner'",
    [t.tenantId],
  );
  await lost("ownersOwn", 100, "location", String(p!.user_id));
  // The buyer agreed to WhatsApp, so a check-in can go.
  await rows(
    `INSERT INTO consents (id, tenant_id, contact_id, purpose, source, notice_version, granted_at, evidence, recorded_by)
     SELECT gen_random_uuid(), tenant_id, contact_id, 'whatsapp', source, notice_version, granted_at, evidence, recorded_by
     FROM consents WHERE id = $1`,
    [t.consentId],
  );
});

describe("win-back", () => {
  it("lists leads lost long enough, skipping skipped reasons, recent and very old losses", async () => {
    const ids = await listed();
    for (const k of ["due", "noReason", "ownersOwn"]) expect(ids, k).toContain(L[k]);
    for (const k of ["fresh", "forty", "elsewhere", "ancient"]) expect(ids, k).not.toContain(L[k]);
    const d = await call<WinbackData>("winback.list", owner, {});
    const item = d.items.find((i) => i.id === L.due)!;
    expect(item.reason).toBe("budget");
    expect(item.daysLost).toBe(100);
    expect(item.canWhatsapp).toBe(true);
    expect(
      JSON.stringify(d, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v)),
    ).not.toMatch(/\+91|9\d{9}/);
  });

  it("an agent sees only their own lost leads", async () => {
    const ids = await listed(agent);
    expect(ids).toContain(L.due);
    expect(ids).not.toContain(L.ownersOwn);
    expect((await call<{ n: number }>("winback.count", agent, {})).n).toBe(ids.length);
  });

  it("firm settings change the wait and the skipped reasons, and can switch it off", async () => {
    await call("winback.settings", owner, { enabled: true, afterDays: 30, skip: ["loan"] });
    let ids = await listed();
    expect(ids).toContain(L.elsewhere);
    expect(ids).not.toContain(L.forty);
    await call("winback.settings", owner, { enabled: true, afterDays: 30, skip: [] });
    expect(await listed()).toContain(L.forty);
    await call("winback.settings", owner, { enabled: false, afterDays: 30, skip: [] });
    expect(await listed()).toEqual([]);
    await call("winback.settings", owner, {
      enabled: true,
      afterDays: 90,
      skip: ["bought_elsewhere", "not_interested"],
    });
    ids = await listed();
    expect(ids).not.toContain(L.forty);
    await expect(
      call("winback.settings", agent, { enabled: false, afterDays: 90, skip: [] }),
    ).rejects.toThrow();
    const [a] = await rows(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'settings.update' AND after ? 'winback'",
      [t.tenantId],
    );
    expect(a!.n).toBe(4);
  });

  it("reopen puts the lead back in play with the owner kept and a call-back tomorrow", async () => {
    const r = await call<{ stage: string }>("winback.reopen", owner, { leadId: L.due });
    const [l] = await rows(
      `SELECT l.closed_at, l.owner_id, l.lost_reason_code, s.category FROM leads l
       JOIN pipeline_stages s ON s.id = l.stage_id WHERE l.id = $1`,
      [L.due],
    );
    expect(l).toMatchObject({ closed_at: null, owner_id: t.agentUserId, category: "open" });
    expect(l!.lost_reason_code).toBeNull();
    expect(r.stage).toBeTruthy();
    const [task] = await rows(
      "SELECT assignee_id, kind, to_char(due_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS at FROM tasks WHERE lead_id = $1 AND title = 'Call back: worth another try'",
      [L.due],
    );
    expect(task).toMatchObject({ assignee_id: t.agentUserId, kind: "call", at: "11:00" });
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM notifications WHERE lead_id = $1 AND kind = 'winback' AND user_id = $2",
      [L.due, t.agentUserId],
    );
    expect(n!.n).toBe(1);
    const [a] = await rows(
      "SELECT after FROM audit_events WHERE entity_id = $1 AND action = 'lead.winback.reopened'",
      [L.due],
    );
    expect(a!.after).toMatchObject({ lostReason: "budget", ownerId: t.agentUserId });
    expect(await listed()).not.toContain(L.due);
    await expect(call("winback.reopen", owner, { leadId: L.due })).rejects.toThrow(/not lost/);
    // The tally counts it, and a booking on it.
    await rows("UPDATE bookings SET lead_id = $2, cancelled_at = NULL WHERE id = $1", [
      t.bookingId,
      L.due,
    ]);
    const d = await call<WinbackData>("winback.list", owner, {});
    expect(d.tally).toMatchObject({ reopened: 1, booked: 1 });
    expect(d.tally.valuePaise > 0n).toBe(true);
  });

  it("a WhatsApp check-in keeps it lost and quiet for 30 days; a new loss starts afresh", async () => {
    await call("winback.checkIn", agent, {
      leadId: L.noReason,
      templateId: t.templateId,
      custom: [],
    });
    const [m] = await rows("SELECT count(*)::int AS n FROM messages WHERE lead_id = $1", [
      L.noReason,
    ]);
    expect(m!.n).toBe(1);
    expect(await listed()).not.toContain(L.noReason);
    const [w] = await rows(
      "SELECT decision, round(extract(epoch FROM quiet_until - decided_at) / 86400) AS days FROM winbacks WHERE lead_id = $1",
      [L.noReason],
    );
    expect(w).toMatchObject({ decision: "checked_in", days: "30" });
    // Reopened by hand and lost again 100 days ago: a new loss, back on the list.
    await rows("UPDATE leads SET closed_at = now() - interval '100 days' WHERE id = $1", [
      L.noReason,
    ]);
    expect(await listed()).toContain(L.noReason);
  });

  it("snooze and drop keep a lead off the list; other firms and open leads are refused", async () => {
    await call("winback.snooze", owner, { leadId: L.ownersOwn, days: 90 });
    expect(await listed()).not.toContain(L.ownersOwn);
    await call("winback.drop", agent, { leadId: L.noReason });
    expect(await listed()).not.toContain(L.noReason);
    const acts = await rows(
      "SELECT DISTINCT action FROM audit_events WHERE tenant_id = $1 AND action LIKE 'lead.winback.%' ORDER BY action",
      [t.tenantId],
    );
    expect(acts.map((a) => a.action)).toEqual([
      "lead.winback.checked_in",
      "lead.winback.dropped",
      "lead.winback.reopened",
      "lead.winback.snoozed",
    ]);
    await expect(
      call("winback.snooze", owner, { leadId: L.ownersOwn, days: 45 }),
    ).rejects.toThrow();
    await expect(call("winback.drop", other.ownerCtx, { leadId: L.fresh })).rejects.toThrow(
      /not found/i,
    );
    await expect(call("winback.reopen", agent, { leadId: L.ownersOwn })).rejects.toThrow(
      /not found/i,
    );
    await expect(call("winback.drop", owner, { leadId: t.leadId })).rejects.toThrow(/not lost/);
  });

  it("the stage change records the picked lost reason", async () => {
    await call("leads.changeStage", owner, {
      leadId: L.due,
      stageId: lostStage,
      lostReasonCode: "not_ready",
      lostReason: "Wants to wait for Diwali",
    });
    const [l] = await rows("SELECT lost_reason_code, lost_reason FROM leads WHERE id = $1", [
      L.due,
    ]);
    expect(l).toEqual({ lost_reason_code: "not_ready", lost_reason: "Wants to wait for Diwali" });
    await expect(
      call("leads.changeStage", owner, { leadId: L.due, stageId: lostStage, lostReasonCode: "x" }),
    ).rejects.toThrow();
  });
});
