import { afterAll, describe, expect, it } from "vitest";
import { verifyAuditChain } from "@/server/audit/verify";
import { closePools, withTenant } from "@/server/db/client";
import { stopJobs } from "@/server/jobs/boss";
import { runAuditChainVerify, runRetentionSweep } from "@/server/jobs/handlers";
import { buildTenant } from "../isolation/fixtures";
import { asAdmin } from "../helpers";

afterAll(async () => {
  await stopJobs();
  await closePools();
});

describe("background jobs", () => {
  it("schedules nightly jobs for a new firm, keyed by tenant", async () => {
    const t = await buildTenant("Sched");
    const rows = await asAdmin(
      async (c) =>
        (
          await c.query(
            "SELECT name, key, data, timezone FROM pgboss.schedule WHERE key = $1 ORDER BY name",
            [t.tenantId],
          )
        ).rows,
    );
    expect(rows.map((r) => r.name)).toEqual(["audit.chain-verify", "retention.sweep", "sla.sweep"]);
    for (const r of rows) {
      expect(r.data).toEqual({ tenantId: t.tenantId });
      expect(r.timezone).toBe("Asia/Kolkata");
    }
  });

  it("verifies an intact audit chain and detects tampering", async () => {
    const t = await buildTenant("Chain");
    const ok = await withTenant({ tenantId: t.tenantId }, verifyAuditChain);
    expect(ok.ok).toBe(true);
    expect(ok.total).toBeGreaterThan(1);

    // Simulate tampering by a superuser who bypasses the append-only triggers.
    await asAdmin(async (c) => {
      await c.query("SET session_replication_role = replica");
      await c.query(
        "UPDATE audit_events SET after = '{\"tampered\":true}' WHERE id = (SELECT id FROM audit_events WHERE tenant_id = $1 ORDER BY seq LIMIT 1)",
        [t.tenantId],
      );
    });
    const bad = await runAuditChainVerify(t.tenantId);
    expect(bad.ok).toBe(false);
    expect(bad.badHash).toBe(1);
  });

  it("retention sweep deletes old invites only for its own tenant and audits it", async () => {
    const a = await buildTenant("RetA");
    const b = await buildTenant("RetB");
    const old = new Date(Date.now() - 90 * 86_400_000);
    await asAdmin((c) =>
      c.query("UPDATE invites SET expires_at = $1 WHERE tenant_id = ANY($2::uuid[])", [
        old,
        [a.tenantId, b.tenantId],
      ]),
    );
    const res = await runRetentionSweep(a.tenantId);
    expect(res.invitesDeleted).toBe(1);
    const left = await asAdmin(
      async (c) =>
        (
          await c.query("SELECT tenant_id FROM invites WHERE tenant_id = ANY($1::uuid[])", [
            [a.tenantId, b.tenantId],
          ])
        ).rows,
    );
    expect(left.map((r) => r.tenant_id)).toEqual([b.tenantId]);
    const audit = await asAdmin(
      async (c) =>
        (
          await c.query(
            "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'retention.sweep'",
            [a.tenantId],
          )
        ).rows,
    );
    expect(audit[0]?.after).toMatchObject({ invitesDeleted: 1 });
  });
});

describe("nightly cron runner", () => {
  it("runs the jobs for every scheduled tenant", async () => {
    const { runNightly } = await import("@/server/jobs/nightly");
    const t = await buildTenant("Nightly");
    const report = await runNightly();
    expect(report.tenants).toBeGreaterThanOrEqual(1);
    const verified = await asAdmin(
      async (c) =>
        (
          await c.query("SELECT count(*)::int AS n FROM pgboss.schedule WHERE key = $1", [
            t.tenantId,
          ])
        ).rows[0].n,
    );
    // retention, audit chain and the SLA sweep
    expect(verified).toBe(3);
  });
});
