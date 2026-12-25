/**
 * Reads sent in one trip (oneTrip) give the same answers as one query at a time, run under the
 * caller's tenant binding (row-level security still hides other firms), and read-only parallel
 * transactions (withTenantRead) refuse writes.
 */
import { count, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { countsInOneTrip, oneTrip } from "@/server/db/batch";
import { withTenant, withTenantRead } from "@/server/db/client";
import { leads, tenants } from "@/server/db/schema";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

let a: TenantWorld;
let b: TenantWorld;
beforeAll(async () => {
  a = await buildTenant("BatchA");
  b = await buildTenant("BatchB");
});

describe("oneTrip", () => {
  it("matches the same questions asked one at a time", async () => {
    await withTenant({ tenantId: a.tenantId }, async (tx) => {
      const [one] = await tx.select({ n: count() }).from(leads);
      const [name] = await tx.select({ name: tenants.name }).from(tenants);
      const r = await oneTrip(tx, {
        leads: tx.select({ n: count() }).from(leads),
        name: tx.select({ name: tenants.name }).from(tenants),
        none: tx
          .select({ id: leads.id })
          .from(leads)
          .where(sql`false`),
      });
      expect(Number(r.leads)).toBe(one!.n);
      expect(r.name).toBe(name!.name);
      expect(r.none).toBeNull();
    });
  });

  it("keeps row-level security: another firm's rows are not counted", async () => {
    const n = await withTenant({ tenantId: a.tenantId }, (tx) =>
      countsInOneTrip(tx, {
        mine: tx.select({ n: count() }).from(leads).where(eq(leads.id, a.leadId)),
        theirs: tx.select({ n: count() }).from(leads).where(eq(leads.id, b.leadId)),
      }),
    );
    expect(n).toEqual({ mine: 1, theirs: 0 });
  });

  it("asks nothing when given nothing", async () => {
    expect(await withTenant({ tenantId: a.tenantId }, (tx) => oneTrip(tx, {}))).toEqual({});
  });
});

describe("withTenantRead", () => {
  it("is bound to the firm and refuses writes", async () => {
    const seen = await withTenantRead({ tenantId: a.tenantId }, async (tx) =>
      tx.select({ id: leads.id }).from(leads).where(eq(leads.id, b.leadId)),
    );
    expect(seen).toEqual([]);
    await expect(
      withTenantRead({ tenantId: a.tenantId }, (tx) =>
        tx.update(leads).set({ source: "walk_in" }).where(eq(leads.id, a.leadId)),
      ),
    ).rejects.toThrow();
  });
});

describe("side-by-side reads under load", () => {
  it("finish even when more pages wait on them than the main pool has connections", async () => {
    // Each outer transaction holds a main-pool connection while it waits for a read. With the
    // reads on the same pool this would hang once every connection was held; they have their own.
    const many = Array.from({ length: 25 }, () =>
      withTenant({ tenantId: a.tenantId }, async (tx) => {
        await tx.select({ n: count() }).from(leads);
        return withTenantRead({ tenantId: a.tenantId }, async (r) => {
          const [x] = await r.select({ n: count() }).from(leads);
          return x!.n;
        });
      }),
    );
    const out = await Promise.all(many);
    expect(out.every((n) => n >= 1)).toBe(true);
  }, 20_000);
});
