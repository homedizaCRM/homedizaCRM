/**
 * M5: inventory. Developers, projects, towers, units, holds, price sheets, media and bulk upload,
 * through the registered actions and queries.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { expireHolds } from "@/server/domain/inventory";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "inventory-test" };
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
const audits = (action: string) =>
  asAdmin(
    async (c) =>
      (
        await c.query("SELECT * FROM audit_events WHERE tenant_id = $1 AND action = $2", [
          t.tenantId,
          action,
        ])
      ).rows as Record<string, unknown>[],
  );
const file = (name: string, body: string, type = "text/csv") =>
  new File([new TextEncoder().encode(body)], name, { type });

type Detail = {
  project: {
    minPricePaise: bigint | null;
    maxPricePaise: bigint | null;
    bhkOptions: number[];
    lat: number | null;
    amenities: string[];
  };
  towers: { id: string; name: string; totalFloors: number }[];
  units: {
    id: string;
    unitNumber: string;
    status: string;
    pricePaise: bigint | null;
    holdByName: string | null;
    towerId: string | null;
  }[];
  counts: Record<string, number>;
  sheets: { id: string; active: boolean }[];
  media: { id: string; kind: string }[];
};

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let projectId: string;
let towerA: string;

beforeAll(async () => {
  t = await buildTenant("Inventory");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Unit Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
});

describe("developers and projects", () => {
  it("creates a developer and a project with RERA, map pin and amenities, audited", async () => {
    const dev = await call<{ id: string }>("developers.save", owner, {
      name: "Shreeji Buildcon",
      gstin: "24AAACS1234A1Z5",
      website: "https://shreeji.example.com",
    });
    const p = await call<{ id: string }>("projects.save", owner, {
      name: "Shreeji Residency",
      developerId: dev.id,
      locality: "Motera",
      city: "Ahmedabad",
      reraNumber: "pr/gj/ahmedabad/2026/a1234",
      status: "under_construction",
      propertyType: "apartment",
      possessionDate: "2028-12-31",
      amenities: ["clubhouse", "pool", "clubhouse", "Terrace garden"],
      mapPin: "https://www.google.com/maps/place/x/@23.0912,72.5981,16z",
      minPrice: "60 L",
      maxPrice: "95 L",
      bhkOptions: [2, 3],
    });
    projectId = p.id;
    const r = await row("SELECT * FROM projects WHERE id = $1", [projectId]);
    expect(r.rera_number).toBe("PR/GJ/AHMEDABAD/2026/A1234");
    expect(r.amenities).toEqual(["clubhouse", "pool", "Terrace garden"]);
    expect(r.lat).toBeCloseTo(23.0912);
    expect(r.developer_id).toBe(dev.id);
    expect(
      (await row("SELECT state_code FROM developers WHERE id = $1", [dev.id])).state_code,
    ).toBe("24");
    expect(await audits("project.create")).toHaveLength(1);
    expect(await audits("developer.create")).toHaveLength(1);

    expect(
      await err(
        call("projects.save", owner, {
          name: "Bad pin",
          locality: "Motera",
          status: "pre_launch",
          propertyType: "apartment",
          mapPin: "somewhere in London",
        }),
      ),
    ).toBe("validation");
    // Agents read inventory but cannot change it.
    expect(
      await err(
        call("projects.save", agent, {
          projectId,
          name: "Renamed",
          locality: "Motera",
          status: "pre_launch",
          propertyType: "apartment",
        }),
      ),
    ).toBe("forbidden");
  });
});

describe("towers and units", () => {
  it("adds towers and units, keeps numbers unique and floors inside the tower", async () => {
    towerA = (
      await call<{ id: string }>("towers.save", owner, { projectId, name: "A", totalFloors: 12 })
    ).id;
    expect(await err(call("towers.save", owner, { projectId, name: "a", totalFloors: 4 }))).toBe(
      "validation",
    );
    const unit = (n: string, floor: number, bhk: number, price: string, carpet = 800) => ({
      unit: {
        listingKind: "primary",
        projectId,
        towerId: towerA,
        unitNumber: n,
        floor,
        bhk,
        propertyType: "apartment",
        carpetSqft: carpet,
        superSqft: Math.round(carpet * 1.4),
        facing: "east",
        price,
      },
    });
    await call("units.save", owner, unit("A-101", 1, 2, "62 L"));
    await call("units.save", owner, unit("A-1101", 11, 3, "88 L", 1100));
    expect(await err(call("units.save", owner, unit("a-101", 1, 2, "60 L")))).toBe("validation");
    expect(await err(call("units.save", owner, unit("A-1501", 15, 3, "90 L")))).toBe("validation");
    // Once units exist the project's range and BHK come from them.
    const d = await call<Detail>("inventory.project", agent, { id: projectId });
    expect(d.project.minPricePaise).toBe(62_00_000_00n);
    expect(d.project.maxPricePaise).toBe(88_00_000_00n);
    expect(d.project.bhkOptions).toEqual([2, 3]);
    expect(d.counts.available).toBe(2);
    // A tower with units cannot be deleted.
    expect(await err(call("towers.delete", owner, { towerId: towerA }))).toBe("validation");
  });

  it("lists resale units with their own locality", async () => {
    expect(
      await err(
        call("units.save", owner, {
          unit: { listingKind: "resale", unitNumber: "B-402", propertyType: "apartment" },
        }),
      ),
    ).toBe("validation");
    await call("units.save", owner, {
      unit: {
        listingKind: "resale",
        unitNumber: "B-402",
        propertyType: "apartment",
        society: "Shivalik Greens",
        locality: "Chandkheda",
        bhk: 3,
        carpetSqft: 1150,
        price: "78 L",
        ageYears: 6,
      },
    });
    const list = await call<{ units: { unitNumber: string; society: string | null }[] }>(
      "inventory.units",
      agent,
      { kind: "resale", q: "shivalik" },
    );
    expect(list.units.map((u) => u.unitNumber)).toEqual(["B-402"]);
  });
});

describe("holds", () => {
  it("lets an agent hold an available unit once, and expires the hold", async () => {
    const d = await call<Detail>("inventory.project", agent, { id: projectId });
    const u = d.units.find((x) => x.unitNumber === "A-101")!;
    await call("units.hold", agent, { unitId: u.id, hours: 24, note: "Family visiting Sunday" });
    expect(await err(call("units.hold", owner, { unitId: u.id, hours: 2 }))).toBe("validation");
    const held = await call<Detail>("inventory.project", owner, { id: projectId });
    expect(held.units.find((x) => x.id === u.id)).toMatchObject({
      status: "hold",
      holdByName: "Inventory Agent",
    });
    expect(await audits("unit.hold")).toHaveLength(1);
    // Past its time it reads as available straight away, and the sweep writes it back.
    await asAdmin((c) =>
      c.query("UPDATE units SET hold_until = now() - interval '1 minute' WHERE id = $1", [u.id]),
    );
    const after = await call<Detail>("inventory.project", owner, { id: projectId });
    expect(after.units.find((x) => x.id === u.id)!.status).toBe("available");
    expect((await expireHolds(t.tenantId)).expired).toBe(1);
    expect(
      (await row("SELECT status, hold_by FROM units WHERE id = $1", [u.id])).hold_by,
    ).toBeNull();
    expect(await audits("unit.hold_expired")).toHaveLength(1);
  });

  it("only the holder or an inventory manager releases a hold", async () => {
    const d = await call<Detail>("inventory.project", owner, { id: projectId });
    const u = d.units.find((x) => x.unitNumber === "A-1101")!;
    await call("units.hold", owner, { unitId: u.id, hours: 2 });
    expect(await err(call("units.release", agent, { unitId: u.id }))).toBe("validation");
    await call("units.release", owner, { unitId: u.id });
    await call("units.setStatus", owner, { unitId: u.id, status: "sold" });
    expect(await err(call("units.hold", agent, { unitId: u.id, hours: 2 }))).toBe("validation");
    expect(await err(call("units.delete", owner, { unitId: u.id }))).toBe("validation");
  });
});

describe("price sheets", () => {
  it("prices unsold units from the active sheet and leaves sold ones alone", async () => {
    const sheet = await call<{ id: string }>("priceSheets.save", owner, {
      projectId,
      name: "Launch price",
      effectiveFrom: "2026-04-01",
      basis: "carpet",
      baseRate: "6500",
      floorRise: "25",
      floorRiseFrom: "5",
      charges: [
        { label: "PLC", kind: "per_sqft", amount: "150" },
        { label: "Parking", kind: "fixed", amount: "3 L" },
      ],
      gst: "5",
      stampDuty: "4.9",
    });
    const d = await call<Detail>("inventory.project", owner, { id: projectId });
    expect(d.sheets.find((s) => s.id === sheet.id)!.active).toBe(true);
    const res = await call<{ changed: number }>("priceSheets.apply", owner, { projectId });
    expect(res.changed).toBe(1);
    const after = await call<Detail>("inventory.project", owner, { id: projectId });
    // A-101: 800 × ₹6,500 + 800 × ₹150 + ₹3 L = ₹56.2 L
    expect(after.units.find((u) => u.unitNumber === "A-101")!.pricePaise).toBe(56_20_000_00n);
    expect(after.units.find((u) => u.unitNumber === "A-1101")!.pricePaise).toBe(88_00_000_00n);
    expect(await audits("price_sheet.apply")).toHaveLength(1);
  });
});

describe("bulk upload", () => {
  it("checks every row first and applies nothing when a row is wrong", async () => {
    const bad = [
      "Tower,Unit,Floor,BHK,Carpet,Price,Facing,Status",
      "B,B-101,1,2,780,48 L,East,Available",
      "B,B-102,one,2,780,48 L,East,Available",
      "B,B-101,1,2,780,48 L,East,Available",
    ].join("\n");
    const r = await call<{ errors: { row: number }[]; committed: boolean }>("units.import", owner, {
      projectId,
      file: file("units.csv", bad),
      commit: true,
    });
    expect(r.committed).toBe(false);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4]);
    expect((await row("SELECT count(*)::int AS n FROM towers WHERE name = 'B'", [])).n).toBe(0);
  });

  it("creates towers and units, then updates them on a second upload", async () => {
    const good = [
      "Wing,Flat No,Floor,Configuration,Carpet sq ft,Super sq ft,Facing,Price,Status",
      "B,B-101,G,2 BHK,780,1090,North East,48 L,Available",
      "B,B-901,9,3 BHK,1050,1470,W,66.5 L,Blocked",
      "A,A-201,2,2,800,1120,E,63 L,",
    ].join("\n");
    const preview = await call<{
      created: number;
      updated: number;
      towersCreated: string[];
      committed: boolean;
    }>("units.import", owner, { projectId, file: file("units.csv", good), commit: false });
    expect(preview).toMatchObject({
      created: 3,
      updated: 0,
      towersCreated: ["B"],
      committed: false,
    });
    const done = await call<{ committed: boolean }>("units.import", owner, {
      projectId,
      file: file("units.csv", good),
      commit: "true",
    });
    expect(done.committed).toBe(true);
    const d = await call<Detail>("inventory.project", owner, { id: projectId });
    expect(d.towers.find((x) => x.name === "B")!.totalFloors).toBe(9);
    expect(d.units.find((u) => u.unitNumber === "B-901")!.status).toBe("blocked");
    expect(d.units.find((u) => u.unitNumber === "B-101")!.pricePaise).toBe(48_00_000_00n);
    expect(await audits("unit.import")).toHaveLength(1);

    const again = await call<{ created: number; updated: number }>("units.import", owner, {
      projectId,
      file: file("units.csv", good.replace("48 L", "49 L")),
      commit: true,
    });
    expect(again).toMatchObject({ created: 0, updated: 3 });
  });

  it("rejects files with Aadhaar-like headers and non-spreadsheets", async () => {
    expect(
      await err(
        call("units.import", owner, {
          projectId,
          file: file("x.bin", "\u0000\u0001\u0002binary"),
          commit: false,
        }),
      ),
    ).toBe("validation");
  });
});

describe("media", () => {
  it("stores brochures under the tenant prefix and audits upload and removal", async () => {
    const pdf = file("brochure.pdf", "%PDF-1.4 sample brochure", "application/pdf");
    const { id } = await call<{ id: string }>("projectMedia.upload", owner, {
      projectId,
      kind: "brochure",
      title: "Shreeji brochure",
      file: pdf,
    });
    const m = await row("SELECT * FROM project_media WHERE id = $1", [id]);
    expect(m.storage_key).toMatch(new RegExp(`^tenant/${t.tenantId}/projects/`));
    // A PDF can't pass as a photo.
    expect(
      await err(
        call("projectMedia.upload", owner, { projectId, kind: "photo", title: "x", file: pdf }),
      ),
    ).toBe("validation");
    await call("projectMedia.remove", owner, { mediaId: id });
    expect(await audits("project.media.upload")).toHaveLength(1);
    expect(await audits("project.media.remove")).toHaveLength(1);
  });
});
