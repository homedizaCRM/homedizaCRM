/**
 * M24 campaigns and ad spend: who a campaign picks (scope, filters, consent), sending WhatsApp and
 * email once per person, skips without consent, the stop-emails link and WhatsApp STOP, scheduling
 * and cancelling, and ad spend against the leads it brought.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { leads, messageTemplates } from "@/server/db/schema";
import {
  applyWhatsappStops,
  confirmUnsubscribe,
  openUnsubscribe,
  runCampaign,
  runDueCampaigns,
  STOP_WORDS,
  type CampaignDelivery,
} from "@/server/domain/campaigns";
import { ensureDefaultPipeline, insertContact, recordConsents } from "@/server/domain/leads";
import { parseStopReplies } from "@/server/integrations/whatsapp";
import { registry } from "@/server/ops/registry";
import type { AdRoiData, CampaignDetailData } from "@/server/queries/campaigns";
import { costPer, fillEmail, monthsBetween, returnMultiple } from "@/lib/campaigns";
import { istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "campaigns-test" };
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
const rows = (sql: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
const TAG = `promo${Date.now().toString(36)}`;
const digits = () => String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
const people: Record<
  "asha" | "bina" | "chirag",
  { contactId: string; leadId: string; phone: string }
> = {} as never;
let marketingTpl: string;
const month = istDateKey(new Date()).slice(0, 7);

/** A delivery that records what would go out. */
function recorder() {
  const sent = { whatsapp: [] as string[], email: [] as { to: string; text: string }[] };
  const delivery: CampaignDelivery = {
    whatsapp: async (_t, ids) => void sent.whatsapp.push(...ids),
    email: async (e) => void sent.email.push({ to: e.to, text: e.text }),
  };
  return { sent, delivery };
}

beforeAll(async () => {
  t = await buildTenant("Campaign");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const p = await ensureDefaultPipeline(tx, t.tenantId);
    const open = p.stages.find((s) => s.category === "open")!;
    const add = async (
      name: string,
      purposes: ("marketing" | "whatsapp" | "servicing")[],
      extra: Partial<typeof leads.$inferInsert> = {},
    ) => {
      const phone = `+9198${digits()}`;
      const contactId = await insertContact(tx, t.tenantId, t.ownerUserId, {
        name,
        phone,
        altPhone: null,
        email: `${name.toLowerCase().split(" ")[0]}.${TAG}@example.com`,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      await recordConsents(
        tx,
        t.tenantId,
        contactId,
        t.ownerUserId,
        {
          source: "form",
          purposes: ["servicing", ...purposes],
        },
        { via: "test" },
      );
      const leadId = uuidv7();
      await tx.insert(leads).values({
        id: leadId,
        tenantId: t.tenantId,
        contactId,
        pipelineId: p.id,
        stageId: open.id,
        ownerId: t.ownerUserId,
        createdBy: t.ownerUserId,
        source: "social",
        subSource: "Diwali Gota",
        tags: [TAG],
        bhk: [3],
        localities: ["Gota"],
        lastActivityAt: new Date("2026-11-01T06:00:00Z"),
        ...extra,
      });
      return { contactId, leadId, phone };
    };
    people.asha = await add("Asha Rao", ["marketing", "whatsapp"]);
    people.bina = await add("Bina Shah", ["marketing"]);
    people.chirag = await add("Chirag Mehta", [], { bhk: [2] });
    marketingTpl = uuidv7();
    await tx.insert(messageTemplates).values({
      id: marketingTpl,
      tenantId: t.tenantId,
      name: "diwali_offer",
      label: "Diwali offer",
      category: "marketing",
      body: "Hi {{1}}, Diwali offers at {{2}}: {{3}}",
      variables: [
        { field: "lead.first_name", fallback: "there" },
        { field: "firm.name", fallback: null },
        { field: "custom", fallback: null },
      ],
    });
  });
});

describe("helpers", () => {
  it("fill email fields and work out costs", () => {
    expect(
      fillEmail("Hi {{first_name}}, {{ agent_name }} from {{firm_name}}{{unknown}}", {
        name: "Asha Rao",
        agentName: "Kavya",
        firmName: "Sabarmati",
      }),
    ).toBe("Hi Asha, Kavya from Sabarmati");
    expect(costPer(10_000_00n, 4)).toBe(2_500_00n);
    expect(costPer(10_000_00n, 0)).toBeNull();
    expect(returnMultiple(42_000_00n, 10_000_00n)).toBe("4.2");
    expect(returnMultiple(1n, 0n)).toBeNull();
    expect(monthsBetween("2026-04", "2027-03")).toBe(12);
  });

  it("read STOP replies from a WhatsApp webhook", () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  { from: "919800000001", text: { body: " stop " } },
                  { from: "919800000002", text: { body: "Tell me more" } },
                  { from: "919800000003", button: { text: "Stop promotions" } },
                  { from: "not-a-number", text: { body: "STOP" } },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(parseStopReplies(body, STOP_WORDS)).toEqual(["919800000001", "919800000003"]);
  });
});

describe("audience", () => {
  it("counts people the filters pick and who can get each channel", async () => {
    const audience = { view: "open", tags: [TAG] };
    const wa = await call<{ people: number; reachable: number; noConsent: number }>(
      "campaigns.preview",
      owner,
      { channel: "whatsapp", audience },
    );
    expect(wa).toMatchObject({ people: 3, reachable: 1, noConsent: 2 });
    const email = await call<{ reachable: number; sample: string[] }>("campaigns.preview", owner, {
      channel: "email",
      audience,
    });
    expect(email.reachable).toBe(2);
    expect(email.sample).toEqual(["Asha Rao", "Bina Shah"]);
    const three = await call<{ people: number }>("campaigns.preview", owner, {
      channel: "email",
      audience: { ...audience, bhk: [3], localities: ["gota"], idleDays: 7 },
    });
    expect(three.people).toBe(2);
    // Sales agents can't run campaigns.
    expect(await err(call("campaigns.preview", agent, { channel: "email", audience }))).toBe(
      "forbidden",
    );
  });
});

describe("WhatsApp campaign", () => {
  it("needs a marketing template, goes once per person with consent, and is audited", async () => {
    const base = {
      name: "Diwali WhatsApp",
      channel: "whatsapp",
      audience: { tags: [TAG] },
      templateId: t.templateId,
      templateCustom: ["https://example.com/diwali"],
    };
    const { id } = await call<{ id: string }>("campaigns.save", owner, base);
    // The fixture template is a utility one: WhatsApp doesn't allow offers in it.
    expect(await err(call("campaigns.send", owner, { campaignId: id }))).toBe("validation");
    await call("campaigns.save", owner, { ...base, campaignId: id, templateId: marketingTpl });
    const r = await call<{ people: number; now: boolean }>("campaigns.send", owner, {
      campaignId: id,
    });
    expect(r).toMatchObject({ people: 3, now: true });
    // Only a draft can be changed or sent.
    expect(await err(call("campaigns.save", owner, { ...base, campaignId: id }))).toBe(
      "validation",
    );
    expect(await err(call("campaigns.send", owner, { campaignId: id }))).toBe("validation");

    const { sent, delivery } = recorder();
    await runCampaign(t.tenantId, id, { delivery });
    await runCampaign(t.tenantId, id, { delivery });
    expect(sent.whatsapp).toHaveLength(1);
    const detail = await call<CampaignDetailData>("campaigns.detail", owner, { campaignId: id });
    expect(detail.campaign.status).toBe("sent");
    expect(detail.counts).toMatchObject({ people: 3, sent: 1, skipped: 2 });
    const byName = Object.fromEntries(detail.people.map((p) => [p.name, p]));
    expect(byName["Asha Rao"]!.status).toBe("sent");
    expect(byName["Bina Shah"]!.skipReason).toBe("no_consent");
    // A broadcast doesn't make a quiet lead look active.
    const [lead] = await rows("SELECT last_activity_at FROM leads WHERE id = $1", [
      people.asha.leadId,
    ]);
    expect((lead!.last_activity_at as Date).toISOString()).toBe("2026-11-01T06:00:00.000Z");
    const actions = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND entity_id = $2 ORDER BY seq",
      [t.tenantId, id],
    );
    expect(actions.map((a) => a.action)).toEqual([
      "campaign.create",
      "campaign.update",
      "campaign.send",
      "campaign.sent",
    ]);
  });
});

describe("email campaign and opting out", () => {
  let campaignId: string;
  let token: string;
  it("emails people with marketing consent, with a stop link and a timeline entry", async () => {
    ({ id: campaignId } = await call<{ id: string }>("campaigns.save", owner, {
      name: "New launch email",
      channel: "email",
      audience: { tags: [TAG] },
      emailSubject: "{{first_name}}, a new launch in Gota",
      emailBody: "Hello {{first_name}},\n\nSabarmati Skyline opens this Sunday.",
    }));
    await call("campaigns.send", owner, { campaignId });
    const { sent, delivery } = recorder();
    await runCampaign(t.tenantId, campaignId, { delivery });
    expect(sent.email.map((e) => e.to).sort()).toEqual([
      `asha.${TAG}@example.com`,
      `bina.${TAG}@example.com`,
    ]);
    const bina = sent.email.find((e) => e.to.startsWith("bina"))!;
    expect(bina.text).toContain("Hello Bina,");
    token = /\/u\/([\w.-]+)/.exec(bina.text)![1]!;
    const [act] = await rows(
      "SELECT kind, data FROM activities WHERE lead_id = $1 AND kind = 'campaign'",
      [people.bina.leadId],
    );
    expect(act!.data).toMatchObject({ campaign: "New launch email" });
  });

  it("stops marketing from the email link, and the next campaign skips them", async () => {
    expect(await openUnsubscribe("nonsense")).toEqual({ state: "gone" });
    expect(await openUnsubscribe(token)).toMatchObject({ state: "open" });
    expect(await confirmUnsubscribe(token, meta)).toEqual({ ok: true });
    expect(await openUnsubscribe(token)).toMatchObject({ state: "done" });
    const [c] = await rows(
      "SELECT count(*)::int AS n FROM consents WHERE contact_id = $1 AND purpose = 'marketing' AND withdrawn_at IS NULL",
      [people.bina.contactId],
    );
    expect(c!.n).toBe(0);
    const [a] = await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'consent.withdraw' AND entity_id = $2",
      [t.tenantId, people.bina.contactId],
    );
    expect(a!.after).toMatchObject({ via: "email_link" });
    const preview = await call<{ reachable: number }>("campaigns.preview", owner, {
      channel: "email",
      audience: { tags: [TAG] },
    });
    expect(preview.reachable).toBe(1);
  });

  it("stops marketing when a buyer replies STOP on WhatsApp", async () => {
    expect(await applyWhatsappStops(t.tenantId, [people.asha.phone.slice(1)])).toBe(1);
    const preview = await call<{ reachable: number }>("campaigns.preview", owner, {
      channel: "whatsapp",
      audience: { tags: [TAG] },
    });
    expect(preview.reachable).toBe(0);
  });
});

describe("scheduling", () => {
  it("goes out at 10 am IST on the day picked, and can be stopped before", async () => {
    const save = (name: string) =>
      call<{ id: string }>("campaigns.save", owner, {
        name,
        channel: "email",
        audience: { tags: [TAG] },
        emailSubject: "Weekend visits",
        emailBody: "Book a weekend site visit with us.",
      });
    const { id } = await save("Scheduled email");
    expect(await err(call("campaigns.send", owner, { campaignId: id, sendOn: "2026-01-01" }))).toBe(
      "validation",
    );
    const tomorrow = istDateKey(new Date(Date.now() + 86_400_000));
    await call("campaigns.send", owner, { campaignId: id, sendOn: tomorrow });
    const { delivery } = recorder();
    const before = new Date(`${tomorrow}T09:30:00+05:30`);
    expect((await runDueCampaigns(t.tenantId, before, { delivery })).campaigns).toBe(0);
    await runDueCampaigns(t.tenantId, new Date(`${tomorrow}T10:05:00+05:30`), { delivery });
    const [c] = await rows("SELECT status FROM campaigns WHERE id = $1", [id]);
    expect(c!.status).toBe("sent");

    const { id: other } = await save("Stopped email");
    await call("campaigns.send", owner, { campaignId: other, sendOn: tomorrow });
    await call("campaigns.cancel", owner, { campaignId: other });
    const [left] = await rows(
      "SELECT count(*)::int AS n FROM campaign_recipients WHERE campaign_id = $1",
      [other],
    );
    expect(left!.n).toBe(0);
    expect(await err(call("campaigns.delete", owner, { campaignId: other }))).toBe("validation");
  });
});

describe("ad spend and return", () => {
  it("records spend and shows cost per lead, visit and booking to firm-wide viewers", async () => {
    expect(
      await err(call("adspend.set", agent, { month, source: "social", amount: "50000" })),
    ).toBe("forbidden");
    await call("adspend.set", owner, {
      month,
      source: "social",
      label: "Diwali Gota",
      amount: "30,000",
    });
    // Same line again changes it.
    await call("adspend.set", owner, {
      month,
      source: "social",
      label: "diwali gota",
      amount: "60000",
    });
    const roi = await call<AdRoiData>("adspend.roi", owner, { from: month, to: month });
    // One line for Diwali Gota (the fixture has its own line this month too).
    expect(roi.spends.filter((s) => s.label.toLowerCase() === "diwali gota")).toHaveLength(1);
    const social = roi.sources.find((s) => s.source === "social")!;
    expect(social.spendPaise).toBe(60_000_00n + 50_000_00n);
    expect(social.leads).toBeGreaterThanOrEqual(3);
    const line = social.lines.find((l) => l.label.toLowerCase() === "diwali gota")!;
    expect(line.leads).toBe(3);
    expect(costPer(line.spendPaise, line.leads)).toBe(20_000_00n);
    expect(await err(call("adspend.roi", owner, { from: month, to: "2020-01" }))).toBe(
      "validation",
    );
    const [a] = await rows(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'adspend.set'",
      [t.tenantId],
    );
    expect(a!.n).toBe(2);
  });
});
