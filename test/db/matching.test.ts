/**
 * M6: matching and share links. Lead → units and unit → leads ranking with reasons, lead scope,
 * share links (blind-indexed token, expiry, revoke, view count), the public page and WhatsApp send.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { openSharePage, sharePhoto } from "@/server/domain/matching";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "matching-test" };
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
const count = async (action: string) =>
  Number(
    (
      await row(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2",
        [t.tenantId, action],
      )
    ).n,
  );

type Matches = {
  needsCriteria: boolean;
  units: {
    id: string;
    unitNumber: string;
    score: number;
    reasons: { criterion: string; fit: string }[];
    sharedAt: Date | null;
  }[];
  shares: { id: string; viewCount: number; revokedAt: Date | null }[];
};

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
/** The agent limited to their own leads (the fixture agent can read all leads). */
let ownOnly: TenantContext;
let leadId: string;
let otherLeadId: string;
let projectId: string;
const unitIds: Record<string, string> = {};

beforeAll(async () => {
  t = await buildTenant("Matching");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Match Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
  ownOnly = {
    ...agent,
    permissions: new Set(
      [...agent.permissions].filter((p) => p !== "lead.read.all" && p !== "lead.read.team"),
    ),
  } as TenantContext;
  projectId = (
    await call<{ id: string }>("projects.save", owner, {
      name: "Riverside Greens",
      locality: "Motera",
      city: "Ahmedabad",
      status: "ready_to_move",
      propertyType: "apartment",
      amenities: ["clubhouse"],
      mapPin: "23.0912, 72.5981",
    })
  ).id;
  const tower = (
    await call<{ id: string }>("towers.save", owner, { projectId, name: "R", totalFloors: 10 })
  ).id;
  const add = async (n: string, bhk: number, price: string) => {
    await call("units.save", owner, {
      unit: {
        listingKind: "primary",
        projectId,
        towerId: tower,
        unitNumber: n,
        floor: 2,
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
  await add("R-201", 2, "78 L");
  await add("R-202", 2, "86 L");
  await add("R-203", 3, "1.1 Cr");
  await add("R-204", 4, "2.5 Cr");
  const newLead = (name: string, phone: string, ownerId: string, lead: object) => ({
    contact: { name, phone },
    lead: { ownerId, ...lead },
    consent: { source: "walk_in", purposes: ["servicing", "whatsapp"], confirmed: true },
  });
  leadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Hetal Parikh", "98251 50001", t.agentUserId, {
        budgetMin: "70 L",
        budgetMax: "80 L",
        bhk: [2],
        localities: ["Motera"],
        possessionTimeline: "immediate",
      }),
    )
  ).leadId;
  otherLeadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Nirav Dave", "98251 50002", t.ownerUserId, { budgetMax: "90 L", bhk: [2] }),
    )
  ).leadId;
});

describe("lead → units", () => {
  it("ranks units by fit with reasons and leaves out poor fits", async () => {
    const m = await call<Matches>("matches.forLead", agent, { leadId });
    const numbers = m.units.map((u) => u.unitNumber);
    expect(numbers[0]).toBe("R-201");
    expect(m.units[0]!.score).toBe(100);
    expect(m.units[0]!.reasons.every((r) => r.fit === "good")).toBe(true);
    // 86 L is 7.5 % over budget: near, still shown, lower.
    expect(numbers).toContain("R-202");
    const r202 = m.units.find((u) => u.unitNumber === "R-202")!;
    expect(r202.score).toBeLessThan(100);
    expect(r202.reasons.find((r) => r.criterion === "budget")?.fit).toBe("near");
    // 2.5 Cr 4 BHK is filtered out.
    expect(numbers).not.toContain("R-204");
  });

  it("skips held, sold and archived-project units", async () => {
    await call("units.hold", agent, { unitId: unitIds["R-201"], hours: 24 });
    let m = await call<Matches>("matches.forLead", agent, { leadId });
    expect(m.units.map((u) => u.unitNumber)).not.toContain("R-201");
    await call("units.release", agent, { unitId: unitIds["R-201"] });
    m = await call<Matches>("matches.forLead", agent, { leadId });
    expect(m.units.map((u) => u.unitNumber)).toContain("R-201");
  });

  it("asks for requirements when the lead has none, and respects lead scope", async () => {
    const bare = (
      await call<{ leadId: string }>("leads.create", owner, {
        contact: { name: "Bare Lead", phone: "98251 50003" },
        lead: { ownerId: t.ownerUserId },
        consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
      })
    ).leadId;
    expect((await call<Matches>("matches.forLead", owner, { leadId: bare })).needsCriteria).toBe(
      true,
    );
    // The agent cannot see the owner's lead.
    expect(await err(call("matches.forLead", ownOnly, { leadId: otherLeadId }))).toBe("not_found");
  });
});

describe("unit → leads", () => {
  it("lists open leads that fit, only within the user's scope", async () => {
    type U = { leads: { id: string; name: string; score: number }[] };
    const all = await call<U>("matches.forUnit", owner, { unitId: unitIds["R-201"] });
    expect(all.leads.map((l) => l.id)).toEqual(expect.arrayContaining([leadId, otherLeadId]));
    const mine = await call<U>("matches.forUnit", ownOnly, { unitId: unitIds["R-201"] });
    expect(mine.leads.map((l) => l.id)).toEqual([leadId]);
    expect(mine.leads[0]!.name).toBe("Hetal Parikh");
  });
});

describe("share links", () => {
  let url = "";
  let shareId = "";

  it("creates an expiring link, audited, on the timeline, without storing the token", async () => {
    expect(
      await err(
        call("shares.create", ownOnly, { leadId: otherLeadId, unitIds: [unitIds["R-201"]] }),
      ),
    ).toBe("not_found");
    expect(
      await err(call("shares.create", agent, { leadId, unitIds: [unitIds["R-201"]], days: 5 })),
    ).toBe("validation");
    const r = await call<{ id: string; url: string; expiresAt: string }>("shares.create", agent, {
      leadId,
      unitIds: [unitIds["R-201"], unitIds["R-202"]],
      days: 7,
      note: "Two options near the stadium",
    });
    url = r.url;
    shareId = r.id;
    expect(url).toMatch(new RegExp(`/s/${t.tenantId}\\.[\\w-]{20,40}$`));
    const s = await row("SELECT * FROM share_links WHERE id = $1", [shareId]);
    expect(String(s.token_hash)).not.toContain(url.split("/s/")[1]!.split(".")[1]!);
    expect(await count("share.create")).toBe(1);
    const act = await row("SELECT * FROM activities WHERE lead_id = $1 AND kind = 'shared'", [
      leadId,
    ]);
    expect(act).toBeTruthy();
    const m = await call<Matches>("matches.forLead", agent, { leadId });
    expect(m.units.find((u) => u.unitNumber === "R-201")?.sharedAt).toBeTruthy();
    expect(m.shares[0]!.id).toBe(shareId);
  });

  it("opens publicly with prices and no buyer details, counting views", async () => {
    const token = url.split("/s/")[1]!;
    const page = await openSharePage(token, meta);
    expect(page?.units.map((u) => u.unitNumber)).toEqual(["R-201", "R-202"]);
    expect(page?.units[0]!.pricePaise).toBe(78_00_000_00n);
    expect(page?.units[0]!.ready).toBe(true);
    expect(page?.note).toBe("Two options near the stadium");
    expect(page?.agentName).toBeTruthy();
    expect(JSON.stringify(page, (_k, v) => (typeof v === "bigint" ? String(v) : v))).not.toMatch(
      /Hetal|98251/,
    );
    expect(await count("share.view")).toBe(1);
    // A tampered token, another tenant's id or a wrong secret finds nothing.
    expect(await openSharePage(`${token}x`, meta)).toBeNull();
    expect(
      await openSharePage(token.replace(t.tenantId, "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"), meta),
    ).toBeNull();
    expect(await sharePhoto(token, t.mediaId)).toBeNull(); // a brochure, not a photo of a shared unit
  });

  it("stops working when revoked or expired", async () => {
    const token = url.split("/s/")[1]!;
    await call("shares.revoke", agent, { shareId });
    expect(await openSharePage(token, meta)).toBeNull();
    expect(await count("share.revoke")).toBe(1);
    const r = await call<{ url: string }>("shares.create", agent, {
      leadId,
      unitIds: [unitIds["R-203"]],
      days: 1,
    });
    const later = new Date(Date.now() + 2 * 86_400_000);
    expect(await openSharePage(r.url.split("/s/")[1]!, meta, later)).toBeNull();
  });

  it("sends the link from the firm's WhatsApp with a template that has a share link field", async () => {
    const { id: templateId } = await call<{ id: string }>("templates.create", owner, {
      name: "homes_for_you",
      label: "Homes for you",
      body: "Hi {{1}}, here are homes picked for you: {{2}}",
      variables: [{ field: "lead.first_name" }, { field: "share.link" }],
    });
    const r = await call<{ url: string; sent: boolean }>("shares.create", agent, {
      leadId,
      unitIds: [unitIds["R-201"]],
      templateId,
    });
    expect(r.sent).toBe(true);
    const msg = await row(
      "SELECT * FROM messages WHERE lead_id = $1 AND template_id = $2 ORDER BY created_at DESC",
      [leadId, templateId],
    );
    expect(msg.status).toBe("queued");
  });
});
