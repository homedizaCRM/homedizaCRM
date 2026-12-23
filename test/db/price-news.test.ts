/**
 * M37 price news: unit price changes and new units are kept as events; Price news lists the
 * project; the buyers who fit a price drop are found in the caller's scope; a send goes only to
 * buyers with marketing and WhatsApp consent, never twice in 14 days, and is audited.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { registry } from "@/server/ops/registry";
import type { PriceNewsData, ProjectNewsData } from "@/server/queries/price-news";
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
let buyer: string;
let partnersBuyer: string;
let marketingTpl: string;

async function openLead(ownerId: string) {
  const [s] = await rows(
    "SELECT id FROM pipeline_stages WHERE pipeline_id = $1 AND category = 'open' ORDER BY position LIMIT 1",
    [t.pipelineId],
  );
  const [l] = await rows(
    `INSERT INTO leads (id, tenant_id, contact_id, pipeline_id, stage_id, owner_id, purpose, budget_min_paise, budget_max_paise, bhk)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'buy', 400000000, 550000000, '{2}')
     RETURNING id`,
    [t.tenantId, t.contactId, t.pipelineId, s!.id, ownerId],
  );
  return String(l!.id);
}

const unitInput = (unitNumber: string, price: string) => ({
  listingKind: "primary",
  projectId: t.projectId,
  towerId: t.towerId,
  unitNumber,
  floor: "2",
  bhk: "2",
  propertyType: "apartment",
  carpetSqft: "800",
  price,
});

beforeAll(async () => {
  t = await buildTenant("PriceNews");
  other = await buildTenant("PriceNewsOther");
  owner = t.ownerCtx;
  await rows("DELETE FROM user_grants WHERE tenant_id = $1 AND user_id = $2", [
    t.tenantId,
    t.agentUserId,
  ]);
  const [a] = await rows("SELECT email FROM users WHERE id = $1", [t.agentUserId]);
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Price Agent", email: String(a!.email), sessionId: "s" },
    { ip: "127.0.0.1", userAgent: "vitest", requestId: "price-news" },
  ))!;
  buyer = await openLead(t.agentUserId);
  const [p] = await rows(
    "SELECT user_id FROM memberships WHERE tenant_id = $1 AND role = 'channel_partner'",
    [t.tenantId],
  );
  partnersBuyer = await openLead(String(p!.user_id));
  // The buyer agreed to marketing and WhatsApp messages.
  for (const purpose of ["marketing", "whatsapp"])
    await rows(
      `INSERT INTO consents (id, tenant_id, contact_id, purpose, source, notice_version, granted_at, evidence, recorded_by)
       SELECT gen_random_uuid(), tenant_id, contact_id, $2, source, notice_version, granted_at, evidence, recorded_by
       FROM consents WHERE id = $1`,
      [t.consentId, purpose],
    );
  const [tpl] = await rows(
    `INSERT INTO message_templates (id, tenant_id, name, label, category, body, variables)
     VALUES (gen_random_uuid(), $1, 'price_update', 'Price update', 'marketing', 'Hi {{1}}, news from {{2}}: {{3}}',
       '[{"field":"lead.first_name","fallback":null},{"field":"project.name","fallback":null},{"field":"price.news","fallback":null}]')
     RETURNING id`,
    [t.tenantId],
  );
  marketingTpl = String(tpl!.id);
  // The fixture unit drops from 50 L to 45 L; a new home is added.
  const [u] = await rows("SELECT unit_number FROM units WHERE id = $1", [t.unitId]);
  await call("units.save", owner, {
    unitId: t.unitId,
    unit: unitInput(String(u!.unit_number), "45 L"),
  });
  await call("units.save", owner, { unit: unitInput("PN-202", "48 L") });
});

describe("price news", () => {
  it("keeps price changes and new units as events, and lists the project", async () => {
    const ev = await rows(
      "SELECT kind, old_paise, new_paise, source FROM unit_price_events WHERE tenant_id = $1 AND unit_id = $2 ORDER BY created_at",
      [t.tenantId, t.unitId],
    );
    expect(ev.at(-1)).toMatchObject({
      kind: "changed",
      old_paise: "500000000",
      new_paise: "450000000",
      source: "edit",
    });
    const d = await call<PriceNewsData>("priceNews.list", owner, {});
    const n = d.news.find((x) => x.projectId === t.projectId)!;
    expect(n.down).toBe(1);
    expect(n.downPct).toBe(-10);
    expect(n.added).toBe(1);
    expect(d.can.tell).toBe(true);
    // A first price is not news, and saving the same price again adds nothing.
    const before = ev.length;
    const [u] = await rows("SELECT unit_number FROM units WHERE id = $1", [t.unitId]);
    await call("units.save", owner, {
      unitId: t.unitId,
      unit: unitInput(String(u!.unit_number), "45 L"),
    });
    const [c] = await rows("SELECT count(*)::int n FROM unit_price_events WHERE unit_id = $1", [
      t.unitId,
    ]);
    expect(c!.n).toBe(before);
  });

  it("finds the buyers who fit the price drop, in the caller's scope", async () => {
    const d = await call<ProjectNewsData>("priceNews.project", owner, {
      projectId: t.projectId,
      kind: "price_down",
    });
    expect(d.kinds).toEqual(expect.arrayContaining(["price_down", "new_units", "rise_coming"]));
    const ids = d.buyers.map((b) => b.leadId);
    expect(ids).toContain(buyer);
    expect(ids).toContain(partnersBuyer);
    expect(d.buyers.find((b) => b.leadId === buyer)!.canMessage).toBe(true);
    expect(d.templates.map((x) => x.id)).toContain(marketingTpl);
    expect(
      JSON.stringify(d, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v)),
    ).not.toMatch(/\+91|9\d{9}/);
    const mine = await call<ProjectNewsData>("priceNews.project", agent, {
      projectId: t.projectId,
      kind: "price_down",
    });
    expect(mine.buyers.map((b) => b.leadId)).toContain(buyer);
    expect(mine.buyers.map((b) => b.leadId)).not.toContain(partnersBuyer);
  });

  it("sends to reachable buyers only, audits, and stays quiet for 14 days", async () => {
    const input = {
      projectId: t.projectId,
      kind: "price_down",
      headline: "Prices reduced by 10% on 2 BHK homes",
      templateId: marketingTpl,
      leadIds: [buyer, partnersBuyer],
    };
    // An agent cannot reach a buyer outside their scope: that one is skipped.
    const r = await call<{ sent: number; skipped: number }>("priceNews.send", agent, input);
    expect(r).toEqual({ sent: 1, skipped: 1 });
    const [m] = await rows(
      "SELECT count(*)::int n FROM messages WHERE tenant_id = $1 AND lead_id = $2",
      [t.tenantId, buyer],
    );
    expect(m!.n).toBe(1);
    const [rec] = await rows(
      "SELECT r.lead_id, a.sent_count, a.skipped_count FROM price_alert_recipients r JOIN price_alerts a ON a.id = r.alert_id WHERE r.tenant_id = $1 AND r.lead_id = $2",
      [t.tenantId, buyer],
    );
    expect(rec).toMatchObject({ sent_count: 1, skipped_count: 1 });
    const [audit] = await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'price_alert.send'",
      [t.tenantId],
    );
    expect(audit!.after).toMatchObject({ kind: "price_down", sent: 1, skipped: 1 });
    // Told already: a second send finds nobody to tell.
    await expect(call("priceNews.send", owner, { ...input, leadIds: [buyer] })).rejects.toThrow(
      /14 days/,
    );
    const d = await call<ProjectNewsData>("priceNews.project", owner, {
      projectId: t.projectId,
      kind: "price_down",
    });
    expect(d.buyers.find((b) => b.leadId === buyer)!.toldAt).not.toBeNull();
    expect(d.history[0]).toMatchObject({ kind: "price_down", sent: 1 });
    const list = await call<PriceNewsData>("priceNews.list", owner, {});
    expect(list.news.find((x) => x.projectId === t.projectId)!.told).toBe(true);
  });

  it("checks the template, the rise date and buyers without consent", async () => {
    const base = {
      projectId: t.projectId,
      kind: "rise_coming",
      headline: "Prices go up soon",
      templateId: marketingTpl,
      leadIds: [partnersBuyer],
    };
    await expect(call("priceNews.send", owner, base)).rejects.toThrow();
    await expect(
      call("priceNews.send", owner, { ...base, effectiveOn: "2020-01-01" }),
    ).rejects.toThrow(/from today/);
    await expect(
      call("priceNews.send", owner, {
        ...base,
        effectiveOn: "2099-01-01",
        templateId: t.templateId,
      }),
    ).rejects.toThrow(/marketing template/);
    // Withdraw marketing consent: nobody can be told.
    await rows(
      "UPDATE consents SET withdrawn_at = now() WHERE tenant_id = $1 AND contact_id = $2 AND purpose = 'marketing'",
      [t.tenantId, t.contactId],
    );
    const d = await call<ProjectNewsData>("priceNews.project", owner, {
      projectId: t.projectId,
      kind: "rise_coming",
    });
    expect(d.buyers.find((b) => b.leadId === partnersBuyer)?.canMessage).toBe(false);
    await expect(
      call("priceNews.send", owner, { ...base, effectiveOn: "2099-01-01" }),
    ).rejects.toThrow(/consent/);
  });

  it("another firm sees none of it", async () => {
    const d = await call<PriceNewsData>("priceNews.list", other.ownerCtx, {});
    expect(d.news.map((n) => n.projectId)).not.toContain(t.projectId);
    await expect(
      call("priceNews.project", other.ownerCtx, { projectId: t.projectId }),
    ).rejects.toThrow();
  });
});
