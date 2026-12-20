/**
 * M13 tower map: "Fit a lead" scores a project's free flats for a lead in the caller's scope, and the
 * availability chart PDF draws a tower floor by floor. Leads outside scope are not found.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/towers/[id]/availability/route";
import type { TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { renderAvailabilityPdf } from "@/server/pdf/availability";
import { towerChart } from "@/server/queries/inventory";
import { registry } from "@/server/ops/registry";
import { resolvePermissions, type Role } from "@/server/policy";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

type Fit = {
  lead: { id: string; name: string; rental: boolean };
  needsCriteria: boolean;
  fits: { id: string; score: number }[];
  sharedIds: string[];
  share: { templates: unknown[]; whatsapp: { mode: string } } | null;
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
const as = (base: TenantContext, role: Role, userId = base.userId): TenantContext => ({
  ...base,
  userId,
  role,
  permissions: resolvePermissions(role, [], []),
  teamIds: [],
});

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let projectId: string;
let towerId: string;
const unitIds: Record<string, string> = {};
let leadId: string;
let vagueLeadId: string;
let ownerLeadId: string;

beforeAll(async () => {
  [t, other] = await Promise.all([buildTenant("TowerMap"), buildTenant("TowerMapOther")]);
  owner = t.ownerCtx;
  agent = as(owner, "sales_agent", t.agentUserId);
  projectId = (
    await call<{ id: string }>("projects.save", owner, {
      name: "Shivalik Greens",
      locality: "Gota",
      city: "Ahmedabad",
      status: "ready_to_move",
      propertyType: "apartment",
    })
  ).id;
  towerId = (
    await call<{ id: string }>("towers.save", owner, { projectId, name: "C", totalFloors: 4 })
  ).id;
  const add = async (n: string, floor: number, bhk: number, price: string) => {
    await call("units.save", owner, {
      unit: {
        listingKind: "primary",
        projectId,
        towerId,
        unitNumber: n,
        floor,
        bhk,
        propertyType: "apartment",
        carpetSqft: 900,
        price,
      },
    });
    unitIds[n] = String(
      (await row("SELECT id FROM units WHERE tenant_id = $1 AND unit_number = $2", [t.tenantId, n]))
        .id,
    );
  };
  await add("C-101", 1, 2, "62 L");
  await add("C-102", 1, 3, "1.2 Cr");
  await add("C-201", 2, 2, "64 L");
  await add("C-202", 2, 2, "65 L");
  await call("units.setStatus", owner, { unitId: unitIds["C-202"], status: "sold" });

  const newLead = (name: string, phone: string, ownerId: string, lead: object) => ({
    contact: { name, phone },
    lead: { ownerId, ...lead },
    consent: { source: "walk_in", purposes: ["servicing", "whatsapp"], confirmed: true },
  });
  leadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Ritu Shah", "98251 71001", t.agentUserId, { budgetMax: "68 L", bhk: [2] }),
    )
  ).leadId;
  vagueLeadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Manan Joshi", "98251 71002", t.agentUserId, {}),
    )
  ).leadId;
  ownerLeadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Owner Only", "98251 71003", t.ownerUserId, { budgetMax: "68 L", bhk: [2] }),
    )
  ).leadId;
});

describe("fit a lead on the tower map", () => {
  it("rings the free flats of this project that suit the lead, best first", async () => {
    const r = await call<Fit>("plan.leadFit", agent, { projectId, leadId });
    expect(r.lead).toMatchObject({ id: leadId, name: "Ritu Shah", rental: false });
    expect(r.needsCriteria).toBe(false);
    const ids = r.fits.map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining([unitIds["C-101"], unitIds["C-201"]]));
    // Sold flats and flats far over budget or the wrong size are not rings.
    expect(ids).not.toContain(unitIds["C-202"]);
    expect(ids).not.toContain(unitIds["C-102"]);
    expect([...r.fits].sort((a, b) => b.score - a.score)).toEqual(r.fits);
    // Agents can share, so the dialog gets the lead's WhatsApp state; no phone leaves the server.
    expect(r.share?.whatsapp.mode).toBeTruthy();
    expect(JSON.stringify(r)).not.toContain("98251");
  });

  it("marks flats already shared with the lead", async () => {
    await call("shares.create", agent, { leadId, unitIds: [unitIds["C-101"]], days: 7 });
    const r = await call<Fit>("plan.leadFit", agent, { projectId, leadId });
    expect(r.sharedIds).toEqual([unitIds["C-101"]]);
  });

  it("asks for a budget or BHK when the lead has none", async () => {
    const r = await call<Fit>("plan.leadFit", agent, { projectId, leadId: vagueLeadId });
    expect(r.needsCriteria).toBe(true);
    expect(r.fits).toEqual([]);
  });

  it("treats a lead outside the caller's scope, or another firm's, as not found", async () => {
    const own = {
      ...agent,
      permissions: new Set(
        [...agent.permissions].filter((p) => p !== "lead.read.all" && p !== "lead.read.team"),
      ),
    } as TenantContext;
    expect(await err(call("plan.leadFit", own, { projectId, leadId: ownerLeadId }))).toBe(
      "not_found",
    );
    expect(await err(call("plan.leadFit", owner, { projectId, leadId: other.leadId }))).toBe(
      "not_found",
    );
    expect(await err(call("plan.leadFit", owner, { projectId: other.projectId, leadId }))).toBe(
      "not_found",
    );
  });

  it("gives no share options to a role that cannot share", async () => {
    const stranger = as(owner, "channel_partner", "00000000-0000-7000-8000-000000000001");
    const accounts = as(owner, "accounts");
    // Accounts cannot read leads at all, even one it happens to have created.
    expect(await err(call("plan.leadFit", accounts, { projectId, leadId }))).toBe("forbidden");
    const r = await call<Fit>("plan.leadFit", owner, { projectId, leadId });
    expect(r.share).not.toBeNull();
    expect(await err(call("plan.leadFit", stranger, { projectId, leadId }))).toBe("not_found");
    // A partner who can see the lead (here: its owner) gets the fit but no way to share.
    const partner = as(owner, "channel_partner", t.agentUserId);
    expect((await call<Fit>("plan.leadFit", partner, { projectId, leadId })).share).toBeNull();
  });
});

describe("book from the map and project flags", () => {
  it("tells the map who can fit, share and book", async () => {
    type D = { can: { fit: boolean; share: boolean; book: boolean } };
    const a = await call<D>("inventory.project", agent, { id: projectId });
    expect(a.can).toMatchObject({ fit: true, share: true });
    const acc = await call<D>("inventory.project", as(owner, "accounts"), { id: projectId });
    expect(acc.can).toMatchObject({ fit: false, share: false, book: true });
  });
});

describe("availability chart PDF", () => {
  it("draws the tower with every flat and its live status", async () => {
    const d = await withTenant(owner, (tx) => towerChart(tx, towerId));
    expect(d.tower).toMatchObject({ name: "C", projectName: "Shivalik Greens", totalFloors: 4 });
    expect(d.units.map((u) => u.unitNumber)).toEqual(["C-101", "C-102", "C-201", "C-202"]);
    expect(d.units.find((u) => u.unitNumber === "C-202")?.status).toBe("sold");
    const bytes = await renderAvailabilityPdf(
      { ...d, by: "Test User", at: "20 Dec 2026, 10:00 am" },
      (k, v) => `${k}${v ? JSON.stringify(v) : ""}`,
    );
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
  });

  it("is not found for another firm's tower and audited by the route", async () => {
    await expect(withTenant(owner, (tx) => towerChart(tx, other.towerId))).rejects.toMatchObject({
      code: "not_found",
    });
    const route = registry.get("towers.availabilityPdf")!;
    expect(route.permission).toBe("inventory.read");
  });
});
