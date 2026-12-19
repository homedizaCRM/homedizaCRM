/**
 * Layer 1: the database catalogue. Fails if any tenant table lacks ENABLE + FORCE RLS and the
 * tenant_isolation policy, if a table is neither tenant-scoped nor on the global allow-list, or if
 * the app/auth roles could bypass RLS or reach tables they should not.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { adminClient } from "../helpers";

/** Tables with no tenant_id, and why. Adding to this list needs a security review. */
export const GLOBAL_TABLES: Record<string, string> = {
  users: "identity; app role reads id/name/image only",
  auth_sessions: "identity (Better Auth)",
  auth_accounts: "identity (Better Auth)",
  auth_verifications: "identity (Better Auth), identifiers are HMAC'd",
  auth_rate_limits: "Better Auth rate-limit counters",
  user_mfa: "identity; TOTP secret encrypted",
  platform_keys: "wrapped platform data key",
  rate_limits: "app rate-limit counters; keys hold no raw PII",
  tenants: "the tenant table itself; RLS on id",
  billing_invoice_counters: "Homediza's invoice number per financial year; no firm data (ADR 0017)",
  billing_webhook_events: "payment-provider event ids already handled; no firm data (ADR 0017)",
  platform_admins: "user ids of platform staff; identity role reads it, app role has no grant",
};

/** Extra permissive policies beyond tenant_isolation. Each widens access, so each is listed. */
const EXTRA_POLICIES = new Set(["memberships.member_self_read", "tenants.member_self_read"]);

let c: pg.Client;
beforeAll(async () => {
  c = adminClient();
  await c.connect();
});
afterAll(() => c.end());

async function publicTables() {
  const r = await c.query<{
    relname: string;
    rls: boolean;
    force: boolean;
    has_tenant: boolean;
    owner: string;
  }>(`
    SELECT cl.relname, cl.relrowsecurity AS rls, cl.relforcerowsecurity AS force,
           EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = cl.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped) AS has_tenant,
           pg_get_userbyid(cl.relowner) AS owner
    FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname = 'public' AND cl.relkind IN ('r', 'p')`);
  return r.rows;
}

describe("catalogue", () => {
  it("every table is tenant-scoped or explicitly global", async () => {
    const tables = await publicTables();
    expect(tables.length).toBeGreaterThan(10);
    const unknown = tables
      .filter((t) => !t.has_tenant && !(t.relname in GLOBAL_TABLES))
      .map((t) => t.relname);
    expect(unknown, "tables with no tenant_id that are not on the global allow-list").toEqual([]);
  });

  it("every tenant table has ENABLE + FORCE RLS and a tenant_isolation policy on app_current_tenant()", async () => {
    const tables = (await publicTables()).filter((t) => t.has_tenant || t.relname === "tenants");
    const policies = (
      await c.query<{
        tablename: string;
        policyname: string;
        cmd: string;
        qual: string | null;
        with_check: string | null;
        permissive: string;
      }>(
        "SELECT tablename, policyname, cmd, qual, with_check, permissive FROM pg_policies WHERE schemaname = 'public'",
      )
    ).rows;
    const problems: string[] = [];
    for (const t of tables) {
      if (!t.rls) problems.push(`${t.relname}: RLS not enabled`);
      if (!t.force) problems.push(`${t.relname}: RLS not forced`);
      const col = t.relname === "tenants" ? "id" : "tenant_id";
      const iso = policies.find(
        (p) => p.tablename === t.relname && p.policyname === "tenant_isolation",
      );
      if (!iso) problems.push(`${t.relname}: no tenant_isolation policy`);
      else {
        if (iso.cmd !== "ALL") problems.push(`${t.relname}: tenant_isolation must be FOR ALL`);
        if (iso.qual !== `(${col} = app_current_tenant())`)
          problems.push(`${t.relname}: unexpected USING ${iso.qual}`);
        if (iso.with_check !== `(${col} = app_current_tenant())`)
          problems.push(`${t.relname}: unexpected WITH CHECK ${iso.with_check}`);
      }
      for (const p of policies.filter(
        (p) => p.tablename === t.relname && p.policyname !== "tenant_isolation",
      )) {
        if (!EXTRA_POLICIES.has(`${p.tablename}.${p.policyname}`))
          problems.push(`${t.relname}: unreviewed policy ${p.policyname}`);
        if (p.cmd !== "SELECT")
          problems.push(`${t.relname}: extra policy ${p.policyname} must be SELECT-only`);
      }
      if (
        policies.some(
          (p) => p.tablename === t.relname && (p.qual === "true" || p.with_check === "true"),
        )
      )
        problems.push(`${t.relname}: policy uses true`);
    }
    expect(problems).toEqual([]);
  });

  it("app and auth roles cannot bypass RLS and own nothing", async () => {
    const roles = (
      await c.query(
        "SELECT rolname, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname IN ('homediza_app','homediza_auth')",
      )
    ).rows;
    expect(roles).toHaveLength(2);
    for (const r of roles) {
      expect(r.rolsuper, r.rolname).toBe(false);
      expect(r.rolbypassrls, r.rolname).toBe(false);
      expect(r.rolcreaterole, r.rolname).toBe(false);
    }
    const owned = (
      await c.query(
        "SELECT relname FROM pg_class WHERE pg_get_userbyid(relowner) IN ('homediza_app','homediza_auth')",
      )
    ).rows;
    expect(owned).toEqual([]);
    const memberOf = (
      await c.query(
        "SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE u.rolname IN ('homediza_app','homediza_auth')",
      )
    ).rows;
    expect(memberOf).toEqual([]);
  });

  it("auth role has no access to any tenant table", async () => {
    const tables = (await publicTables()).filter((t) => t.has_tenant || t.relname === "tenants");
    const leaks: string[] = [];
    for (const t of tables) {
      for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        const r = await c.query("SELECT has_table_privilege('homediza_auth', $1, $2) AS ok", [
          `public.${t.relname}`,
          priv,
        ]);
        if (r.rows[0].ok) leaks.push(`${t.relname}:${priv}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("app role sees only display columns of identity tables", async () => {
    const check = async (table: string, col: string) =>
      (
        await c.query("SELECT has_column_privilege('homediza_app', $1, $2, 'SELECT') AS ok", [
          `public.${table}`,
          col,
        ])
      ).rows[0].ok as boolean;
    expect(await check("users", "name")).toBe(true);
    expect(await check("users", "email_enc")).toBe(false);
    expect(await check("users", "phone_number_enc")).toBe(false);
    for (const t of [
      "auth_sessions",
      "auth_accounts",
      "auth_verifications",
      "user_mfa",
      "platform_keys",
    ]) {
      const r = await c.query("SELECT has_table_privilege('homediza_app', $1, 'SELECT') AS ok", [
        `public.${t}`,
      ]);
      expect(r.rows[0].ok, t).toBe(false);
    }
  });

  it("audit_events is append-only for the app role", async () => {
    for (const priv of ["UPDATE", "DELETE", "TRUNCATE"]) {
      const r = await c.query(
        "SELECT has_table_privilege('homediza_app', 'public.audit_events', $1) AS ok",
        [priv],
      );
      expect(r.rows[0].ok, priv).toBe(false);
    }
  });

  it("no SECURITY DEFINER functions in public", async () => {
    const r = await c.query(
      "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosecdef",
    );
    expect(r.rows).toEqual([]);
  });
});
