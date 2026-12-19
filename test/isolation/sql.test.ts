/**
 * Layer 2: raw SQL as the app role. With tenant A bound, every tenant table must refuse to read,
 * update, delete or insert tenant B's rows, and with no tenant bound it must show nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePools } from "@/server/db/client";
import { asAdmin, asAppRole } from "../helpers";
import { getWorld } from "./world";
import type { TenantWorld } from "./fixtures";

let a: TenantWorld;
let b: TenantWorld;
let tables: { name: string; col: string; cols: string[] }[] = [];

beforeAll(async () => {
  ({ a, b } = await getWorld());
  tables = await asAdmin(async (c) => {
    const r = await c.query<{ relname: string }>(`
      SELECT cl.relname FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relkind = 'r'
        AND (cl.relname = 'tenants' OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = cl.oid AND a.attname = 'tenant_id'))`);
    const out = [];
    for (const { relname } of r.rows) {
      const cols = await c.query<{ attname: string }>(
        `SELECT attname FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped AND attidentity = '' AND attgenerated = '' ORDER BY attnum`,
        [`public.${relname}`],
      );
      out.push({
        name: relname,
        col: relname === "tenants" ? "id" : "tenant_id",
        cols: cols.rows.map((x) => x.attname),
      });
    }
    return out;
  });
});
afterAll(closePools);

const bind = (tenantId: string | null) =>
  tenantId ? `SELECT set_config('app.tenant_id', '${tenantId}', true)` : "SELECT 1";

describe("raw SQL as homediza_app", () => {
  it("covers every tenant table and each has rows for tenant B", async () => {
    expect(tables.length).toBeGreaterThanOrEqual(13);
    const empty: string[] = [];
    await asAdmin(async (c) => {
      for (const t of tables) {
        const r = await c.query(
          `SELECT count(*)::int AS n FROM "${t.name}" WHERE "${t.col}" = $1`,
          [b.tenantId],
        );
        if (r.rows[0].n === 0) empty.push(t.name);
      }
    });
    expect(empty, "tenant tables without fixture rows for B (add them in fixtures.ts)").toEqual([]);
  });

  it("with no tenant bound, every tenant table is empty", async () => {
    await asAppRole(async (c) => {
      for (const t of tables) {
        await c.query("BEGIN");
        const r = await c.query(`SELECT count(*)::int AS n FROM "${t.name}"`);
        await c.query("ROLLBACK");
        expect(r.rows[0].n, t.name).toBe(0);
      }
    });
  });

  it("with tenant A bound, B's rows cannot be read, updated or deleted", async () => {
    await asAppRole(async (c) => {
      for (const t of tables) {
        await c.query("BEGIN");
        await c.query(bind(a.tenantId));
        const sel = await c.query(
          `SELECT count(*)::int AS n FROM "${t.name}" WHERE "${t.col}" = $1`,
          [b.tenantId],
        );
        expect(sel.rows[0].n, `${t.name} select`).toBe(0);
        const own = await c.query(`SELECT count(*)::int AS n FROM "${t.name}"`);
        expect(own.rows[0].n, `${t.name} sees own rows`).toBeGreaterThan(0);
        if (t.name === "billing_invoices") {
          // Issued GST invoices: the app role can neither edit nor delete them, for any firm.
          for (const sql of [
            `UPDATE "${t.name}" SET "${t.col}" = "${t.col}" WHERE "${t.col}" = $1`,
            `DELETE FROM "${t.name}" WHERE "${t.col}" = $1`,
          ]) {
            await c.query("SAVEPOINT w");
            const denied = await c.query(sql, [b.tenantId]).then(
              () => null,
              (e: { code?: string }) => e.code,
            );
            await c.query("ROLLBACK TO SAVEPOINT w");
            expect(denied, `${t.name} write`).toBe("42501");
          }
        } else if (t.name !== "audit_events" && t.name !== "tenant_keys") {
          const upd = await c.query(
            `UPDATE "${t.name}" SET "${t.col}" = "${t.col}" WHERE "${t.col}" = $1`,
            [b.tenantId],
          );
          expect(upd.rowCount, `${t.name} update`).toBe(0);
          if (t.name === "invoice_counters" || t.name === "subscriptions") {
            // The app role has no DELETE on the invoice number series or a firm's plan at all.
            await c.query("SAVEPOINT d");
            const denied = await c
              .query(`DELETE FROM "${t.name}" WHERE "${t.col}" = $1`, [b.tenantId])
              .then(
                () => null,
                (e: { code?: string }) => e.code,
              );
            await c.query("ROLLBACK TO SAVEPOINT d");
            expect(denied, `${t.name} delete`).toBe("42501");
          } else if (t.name !== "tenants") {
            const del = await c.query(`DELETE FROM "${t.name}" WHERE "${t.col}" = $1`, [
              b.tenantId,
            ]);
            expect(del.rowCount, `${t.name} delete`).toBe(0);
          }
        }
        await c.query("ROLLBACK");
      }
    });
  });

  it("with tenant A bound, rows cannot be written into B or moved to B", async () => {
    await asAppRole(async (c) => {
      for (const t of tables) {
        // INSERT a copy of one of A's rows, relabelled as B's.
        const select = t.cols
          .map((col) =>
            col === t.col
              ? `'${b.tenantId}'::uuid`
              : col === "id" && t.name !== "tenants"
                ? "gen_random_uuid()"
                : `"${col}"`,
          )
          .join(", ");
        await c.query("BEGIN");
        await c.query(bind(a.tenantId));
        const ins = await c
          .query(
            `INSERT INTO "${t.name}" (${t.cols.map((x) => `"${x}"`).join(", ")}) SELECT ${select} FROM "${t.name}" LIMIT 1`,
          )
          .then(
            () => null,
            (e: { code?: string; message: string }) => e,
          );
        await c.query("ROLLBACK");
        expect(ins, `${t.name} insert into B must fail`).not.toBeNull();
        expect(`${ins?.code} ${ins?.message}`, t.name).toMatch(
          /42501|row-level security|permission denied/,
        );

        if (t.name === "audit_events" || t.name === "tenant_keys") continue;
        await c.query("BEGIN");
        await c.query(bind(a.tenantId));
        const mv = await c.query(`UPDATE "${t.name}" SET "${t.col}" = $1`, [b.tenantId]).then(
          () => null,
          (e: { code?: string; message: string }) => e,
        );
        await c.query("ROLLBACK");
        expect(mv, `${t.name} move to B must fail`).not.toBeNull();
      }
    });
  });

  it("audit_events cannot be changed or deleted even by its own tenant", async () => {
    await asAppRole(async (c) => {
      await c.query("BEGIN");
      await c.query(bind(a.tenantId));
      const e = await c.query("DELETE FROM audit_events").then(
        () => null,
        (err: Error) => err,
      );
      await c.query("ROLLBACK");
      expect(e?.message).toMatch(/permission denied|append-only/);
    });
    await asAdmin(async (c) => {
      const e = await c.query("UPDATE audit_events SET action = 'x'").then(
        () => null,
        (err: Error) => err,
      );
      expect(e?.message).toMatch(/append-only/);
    });
  });
});
