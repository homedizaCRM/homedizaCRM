/**
 * M15 developer mandates: terms and slabs are validated, two mandates cannot overlap on one project,
 * bookings in the period count towards the target, the slab for the next unit becomes the default
 * booking commission, and the unit block stays inside the project. No access across firms.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { mandateNudges } from "@/server/domain/mandates";
import { registry } from "@/server/ops/registry";
import { resolvePermissions, type Role } from "@/server/policy";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

type Detail = {
  mandate: { soldUnits: number; nextBps: number | null; blockUnits: number; developerId: string };
  progress: { units: number; valuePaise: bigint; commissionPaise: bigint };
  sold: { nth: number; commissionBps: number; unitNumber: string | null }[];
  block: { id: string }[];
  unitOptions: { id: string; inBlock: boolean }[];
};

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
const row = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows[0] as Record<string, unknown>);
const as = (base: TenantContext, role: Role): TenantContext => ({
  ...base,
  role,
  permissions: resolvePermissions(role, [], []),
  teamIds: [],
});

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let projectId: string;
let mandateId: string;
const unitIds: Record<string, string> = {};

beforeAll(async () => {
  [t, other] = await Promise.all([buildTenant("Mandates"), buildTenant("MandatesOther")]);
  owner = t.ownerCtx;
  projectId = (
    await call<{ id: string }>("projects.save", owner, {
      name: "Riverfront Heights",
      locality: "Ambli",
      city: "Ahmedabad",
      status: "under_construction",
      propertyType: "apartment",
      developerId: t.developerId,
    })
  ).id;
  for (const n of ["R-101", "R-102", "R-201"]) {
    await call("units.save", owner, {
      unit: {
        listingKind: "primary",
        projectId,
        unitNumber: n,
        bhk: 3,
        propertyType: "apartment",
        carpetSqft: 1200,
        price: "1 Cr",
      },
    });
    unitIds[n] = String(
      (await row("SELECT id FROM units WHERE tenant_id = $1 AND unit_number = $2", [t.tenantId, n]))
        .id,
    );
  }
});

const terms = (over: object = {}) => ({
  projectId,
  kind: "exclusive",
  startsOn: "2026-10-01",
  endsOn: "2027-09-30",
  targetUnits: 10,
  targetValue: "10 Cr",
  commissionSlabs: [
    { fromUnit: 3, percent: "3" },
    { fromUnit: 1, percent: "2" },
  ],
  ...over,
});

describe("mandate terms", () => {
  it("creates a mandate for the project's developer and audits it", async () => {
    mandateId = (await call<{ id: string }>("mandates.create", owner, terms())).id;
    const m = await row("SELECT * FROM mandates WHERE id = $1", [mandateId]);
    expect(m.developer_id).toBe(t.developerId);
    expect(m.commission_slabs).toEqual([
      { fromUnit: 1, bps: 200 },
      { fromUnit: 3, bps: 300 },
    ]);
    const a = await row(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'mandate.create' AND entity_id = $2",
      [t.tenantId, mandateId],
    );
    expect(a.n).toBe(1);
  });

  it("refuses bad terms and overlapping dates", async () => {
    expect(
      await err(
        call("mandates.create", owner, terms({ startsOn: "2027-06-01", endsOn: "2028-01-01" })),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("mandates.create", owner, terms({ startsOn: "2028-01-01", endsOn: "2027-01-01" })),
      ),
    ).toBe("validation");
    expect(
      await err(
        call(
          "mandates.create",
          owner,
          terms({
            startsOn: "2028-01-01",
            endsOn: "2028-12-31",
            commissionSlabs: [{ fromUnit: 2, percent: "2" }],
          }),
        ),
      ),
    ).toBe("validation");
    expect(
      await err(
        call(
          "mandates.create",
          owner,
          terms({
            startsOn: "2028-01-01",
            endsOn: "2028-12-31",
            commissionSlabs: [{ fromUnit: 1, percent: "25" }],
          }),
        ),
      ),
    ).toBe("validation");
  });
});

describe("progress and slab commission", () => {
  it("counts bookings in the period and defaults their commission to the slab", async () => {
    for (const [i, n] of ["R-101", "R-102", "R-201"].entries()) {
      const { leadId } = await call<{ leadId: string }>("leads.create", owner, {
        contact: { name: `Buyer ${i}`, phone: `98251 7300${i}` },
        lead: { ownerId: t.ownerUserId },
        consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
      });
      await call("bookings.create", owner, {
        leadId,
        unitId: unitIds[n],
        bookedOn: `2026-11-0${i + 1}`,
        agreementValue: "1 Cr",
      });
    }
    const d = await call<Detail>("mandates.get", owner, { id: mandateId });
    expect(d.progress.units).toBe(3);
    expect(d.progress.valuePaise).toBe(3_00_00_000_00n);
    expect(d.sold.map((s) => s.commissionBps)).toEqual([200, 200, 300]);
    expect(d.progress.commissionPaise).toBe(7_00_000_00n);
    expect(d.mandate.nextBps).toBe(300);
  });

  it("does not count bookings outside the dates", async () => {
    const { leadId } = await call<{ leadId: string }>("leads.create", owner, {
      contact: { name: "Early Buyer", phone: "98251 73009" },
      lead: { ownerId: t.ownerUserId },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    });
    await call("bookings.create", owner, {
      leadId,
      projectId,
      bookedOn: "2026-09-15",
      agreementValue: "90 L",
    });
    const d = await call<Detail>("mandates.get", owner, { id: mandateId });
    expect(d.progress.units).toBe(3);
  });
});

describe("unit block", () => {
  it("sets the block from the project's own units only", async () => {
    await call("mandates.setUnits", owner, {
      mandateId,
      unitIds: [unitIds["R-101"], unitIds["R-102"]],
    });
    let d = await call<Detail>("mandates.get", owner, { id: mandateId });
    expect(d.block.map((u) => u.id).sort()).toEqual([unitIds["R-101"], unitIds["R-102"]].sort());
    expect(await err(call("mandates.setUnits", owner, { mandateId, unitIds: [t.unitId] }))).toBe(
      "not_found",
    );
    await call("mandates.setUnits", owner, { mandateId, unitIds: [unitIds["R-102"]] });
    d = await call<Detail>("mandates.get", owner, { id: mandateId });
    expect(d.block).toHaveLength(1);
  });

  it("refuses a unit in another mandate's block", async () => {
    // The fixture mandate holds t.unitId; a second mandate on the fixture project cannot take it.
    const second = await call<{ id: string }>("mandates.create", owner, {
      projectId: t.projectId,
      startsOn: "2027-04-01",
      endsOn: "2027-12-31",
    });
    expect(
      await err(call("mandates.setUnits", owner, { mandateId: second.id, unitIds: [t.unitId] })),
    ).toBe("validation");
  });

  it("frees the block when the mandate is deleted", async () => {
    const tmp = await call<{ id: string }>(
      "mandates.create",
      owner,
      terms({ startsOn: "2029-01-01", endsOn: "2029-12-31" }),
    );
    await call("mandates.setUnits", owner, { mandateId: tmp.id, unitIds: [unitIds["R-201"]] });
    await call("mandates.delete", owner, { id: tmp.id });
    const u = await row("SELECT mandate_id FROM units WHERE id = $1", [unitIds["R-201"]]);
    expect(u.mandate_id).toBeNull();
  });
});

describe("access", () => {
  it("lets managers and accounts read, only owner and admin manage", async () => {
    const accounts = as(owner, "accounts");
    const manager = as(owner, "sales_manager");
    const agent = as(owner, "sales_agent");
    expect(await err(call("mandates.get", accounts, { id: mandateId }))).toBeNull();
    expect(await err(call("mandates.list", manager, {}))).toBeNull();
    expect(await err(call("mandates.list", agent, {}))).toBe("forbidden");
    expect(await err(call("mandates.delete", manager, { id: mandateId }))).toBe("forbidden");
    expect(await err(call("mandates.update", accounts, { id: mandateId, ...terms() }))).toBe(
      "forbidden",
    );
  });

  it("hides one firm's mandates from another", async () => {
    expect(await err(call("mandates.get", other.ownerCtx, { id: mandateId }))).toBe("not_found");
    const list = await call<{ rows: { id: string }[] }>("mandates.list", other.ownerCtx, {
      view: "all",
    });
    expect(list.rows.map((r) => r.id)).not.toContain(mandateId);
  });
});

describe("ending reminders", () => {
  it("nudges managers once before the end and once after it", async () => {
    const now = new Date("2027-09-15T06:00:00Z");
    const first = await mandateNudges(t.tenantId, now);
    expect(first.ending).toBeGreaterThanOrEqual(1);
    expect(first.ended).toBeGreaterThanOrEqual(1);
    const n = await row(
      "SELECT count(*)::int AS n FROM notifications WHERE tenant_id = $1 AND user_id = $2 AND kind = 'mandate_ending' AND data->>'mandateId' = $3",
      [t.tenantId, t.ownerUserId, mandateId],
    );
    expect(n.n).toBe(1);
    expect(await mandateNudges(t.tenantId, now)).toEqual({ ending: 0, ended: 0 });
    const after = await mandateNudges(t.tenantId, new Date("2027-10-02T06:00:00Z"));
    expect(after.ended).toBeGreaterThanOrEqual(1);
  });

  it("asks again when the end date moves", async () => {
    await call("mandates.update", owner, { id: mandateId, ...terms({ endsOn: "2027-10-20" }) });
    const m = await row("SELECT ending_nudged_at, ended_nudged_at FROM mandates WHERE id = $1", [
      mandateId,
    ]);
    expect(m.ending_nudged_at).toBeNull();
    expect(m.ended_nudged_at).toBeNull();
  });
});
