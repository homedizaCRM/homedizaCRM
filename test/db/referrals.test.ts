/**
 * M38 referral rewards: a buyer's code and private link; a friend's form makes a referred lead for
 * the buyer's agent (with consent), known numbers earn nothing; staff can type a code; a confirmed
 * booking earns the reward once, cancelling the booking cancels it, Accounts marks it paid; the
 * link can be switched off and stops on erasure. Every step is audited.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { units } from "@/server/db/schema";
import { eraseReferrer, referralPage, submitReferral } from "@/server/domain/referrals";
import { registry } from "@/server/ops/registry";
import type { LeadReferralData, ReferralsData, RewardsData } from "@/server/queries/referrals";
import { istDateKey } from "@/lib/format";
import { CODE_PATTERN } from "@/lib/referrals";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "referrals-test" };
const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const rows = (q: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(q, args)).rows as Record<string, unknown>[]);
const err = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
};
const today = istDateKey(new Date());

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let token: string;
let code: string;
let referrerId: string;

const audits = async (action: string) =>
  Number(
    (
      await rows(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2",
        [t.tenantId, action],
      )
    )[0]!.n,
  );

async function freeUnit(n: string) {
  const id = uuidv7();
  await withTenant({ tenantId: t.tenantId, userId: t.ownerUserId }, (tx) =>
    tx.insert(units).values({
      id,
      tenantId: t.tenantId,
      projectId: t.projectId,
      towerId: t.towerId,
      unitNumber: n,
      status: "available",
    }),
  );
  return id;
}

const friend = (phone: string, extra: Record<string, unknown> = {}) => ({
  token,
  name: "Meera Kapadia",
  phone,
  email: null,
  message: "Looking for a 3 BHK near the river.",
  consentContact: true as const,
  consentWhatsapp: true,
  consentMarketing: false,
  ...extra,
});

const leadFor = () =>
  rows(
    `SELECT l.id, l.owner_id, l.source, l.sub_source FROM leads l JOIN contacts c ON c.id = l.contact_id
     WHERE l.tenant_id = $1 AND c.name = 'Meera Kapadia' AND l.sub_source LIKE 'Referral %'
     ORDER BY l.created_at`,
    [t.tenantId],
  );

beforeAll(async () => {
  t = await buildTenant("Referrals");
  other = await buildTenant("ReferralsOther");
  owner = t.ownerCtx;
  // Start without the isolation fixture's referrer (and its referral and reward).
  await rows("DELETE FROM referrers WHERE tenant_id = $1", [t.tenantId]);
  await rows("DELETE FROM user_grants WHERE tenant_id = $1 AND user_id = $2", [
    t.tenantId,
    t.agentUserId,
  ]);
  const [a] = await rows("SELECT email FROM users WHERE id = $1", [t.agentUserId]);
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Referral Agent", email: String(a!.email), sessionId: "s" },
    { ip: "127.0.0.1", userAgent: "vitest", requestId: "referrals" },
  ))!;
});

describe("links and codes", () => {
  it("the agent makes the buyer's code and link once; asking again returns the same", async () => {
    const r = await call<{ referrerId: string; code: string; url: string }>(
      "referral.link",
      agent,
      { leadId: t.leadId },
    );
    expect(r.code).toMatch(CODE_PATTERN);
    expect(r.url).toContain("/r/");
    token = r.url.split("/r/")[1]!;
    code = r.code;
    referrerId = r.referrerId;
    const again = await call<{ url: string; code: string }>("referral.link", agent, {
      leadId: t.leadId,
    });
    expect(again).toMatchObject({ url: r.url, code: r.code });
    expect(await audits("referral.link")).toBe(1);
    // The token is not stored in plain text.
    const [row] = await rows("SELECT token_hash, token_enc FROM referrers WHERE id = $1", [
      referrerId,
    ]);
    expect(String(row!.token_hash)).not.toContain(token.split(".")[1]!);
    expect(String(row!.token_enc)).not.toContain(token.split(".")[1]!);
  });

  it("the public page shows the firm and the buyer's first name only", async () => {
    const p = await referralPage(token);
    expect(p?.firmName).toBeTruthy();
    expect(p?.referrer).toBe("Referrals");
    expect(await referralPage(`${other.tenantId}.${token.split(".")[1]}`)).toBeNull();
    expect(await referralPage("not-a-token-at-all")).toBeNull();
  });

  it("another firm cannot make a link for this lead", async () => {
    expect(await err(call("referral.link", other.ownerCtx, { leadId: t.leadId }))).toBe(
      "not_found",
    );
  });
});

describe("the friend's form", () => {
  it("a new friend becomes a referred lead for the buyer's agent, with consent", async () => {
    await submitReferral(friend("+919898012340"), meta);
    const leads = await leadFor();
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ source: "referral", owner_id: t.agentUserId });
    const [ref] = await rows("SELECT via, referrer_id FROM referrals WHERE lead_id = $1", [
      leads[0]!.id,
    ]);
    expect(ref).toMatchObject({ via: "link", referrer_id: referrerId });
    const consents = await rows(
      `SELECT purpose FROM consents WHERE contact_id = (SELECT contact_id FROM leads WHERE id = $1) ORDER BY purpose`,
      [leads[0]!.id],
    );
    expect(consents.map((c) => c.purpose)).toEqual(["servicing", "whatsapp"]);
    const [act] = await rows(
      "SELECT data FROM activities WHERE lead_id = $1 AND kind = 'referral'",
      [leads[0]!.id],
    );
    expect(act!.data).toMatchObject({ code, via: "link" });
    // The friend's number is not in the audit log.
    const audit = await rows(
      "SELECT after::text AS a FROM audit_events WHERE tenant_id = $1 AND entity_id = (SELECT contact_id::text FROM leads WHERE id = $2)",
      [t.tenantId, leads[0]!.id],
    );
    expect(audit.map((x) => x.a).join(" ")).not.toContain("9898012340");
  });

  it("the same friend again adds a note to the open lead; no second lead or referral", async () => {
    await submitReferral(friend("+919898012340", { message: "Also 4 BHK please." }), meta);
    const leads = await leadFor();
    expect(leads).toHaveLength(1);
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM activities WHERE lead_id = $1 AND kind = 're_enquiry'",
      [leads[0]!.id],
    );
    expect(n!.n).toBe(1);
  });

  it("the honeypot and missing consent stop a send; a switched-off link answers that it no longer works", async () => {
    await submitReferral(friend("+919898012341", { website: "spam.example" }), meta);
    expect(await leadFor()).toHaveLength(1);
    expect(
      (await import("@/server/domain/referrals")).submitReferralInput.safeParse(
        friend("+919898012342", { consentContact: false }),
      ).success,
    ).toBe(false);
    expect(
      await err(
        submitReferral(
          friend("+919898012343", { token: `${other.tenantId}.${token.split(".")[1]}` }),
          meta,
        ),
      ),
    ).toBe("validation");
  });
});

describe("codes typed by staff", () => {
  it("staff tie a lead to a buyer's code; not their own, not twice; and can undo it", async () => {
    const [c] = await rows(
      "INSERT INTO contacts (id, tenant_id, name) VALUES (gen_random_uuid(), $1, 'Kiran Joshi') RETURNING id",
      [t.tenantId],
    );
    const [s] = await rows(
      "SELECT id FROM pipeline_stages WHERE pipeline_id = $1 AND category = 'open' ORDER BY position LIMIT 1",
      [t.pipelineId],
    );
    const [l] = await rows(
      `INSERT INTO leads (id, tenant_id, contact_id, pipeline_id, stage_id, owner_id, purpose)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'buy') RETURNING id`,
      [t.tenantId, c!.id, t.pipelineId, s!.id, t.agentUserId],
    );
    const leadId = String(l!.id);
    expect(await err(call("referral.attach", agent, { leadId, code: "ZZZZZZ" }))).toBe(
      "validation",
    );
    expect(await err(call("referral.attach", agent, { leadId: t.leadId, code }))).toBe(
      "validation",
    );
    await call("referral.attach", agent, { leadId, code: code.toLowerCase() });
    expect(await err(call("referral.attach", agent, { leadId, code }))).toBe("validation");
    const card = await call<LeadReferralData>("referral.lead", agent, { leadId });
    expect(card.referredBy).toMatchObject({ code, via: "staff", leadId: t.leadId });
    await call("referral.remove", agent, { leadId });
    expect(
      (await call<LeadReferralData>("referral.lead", agent, { leadId })).referredBy,
    ).toBeNull();
    expect(await audits("referral.attach")).toBeGreaterThanOrEqual(2);
    expect(await audits("referral.remove")).toBe(1);
  });
});

describe("rewards", () => {
  it("a confirmed booking earns the reward once; cancelling cancels it; Accounts pays the next", async () => {
    const [friendLead] = await leadFor();
    const leadId = String(friendLead!.id);
    // Other bookings in the firm do not count: the friend has not booked yet.
    const before = await call<LeadReferralData>("referral.lead", agent, { leadId: t.leadId });
    expect(before.own).toMatchObject({ friends: 1, booked: 0 });
    const b1 = await call<{ id: string }>("bookings.create", owner, {
      leadId,
      unitId: await freeUnit("RF-101"),
      bookedOn: today,
      agreementValue: "95 L",
    });
    const reward = async (bookingId: string) =>
      (await rows("SELECT * FROM referral_rewards WHERE booking_id = $1", [bookingId]))[0];
    expect(await reward(b1.id)).toMatchObject({
      status: "earned",
      kind: "cash",
      amount_paise: "2500000",
    });
    await call("bookings.cancel", owner, { bookingId: b1.id, reason: "Buyer withdrew" });
    expect((await reward(b1.id))!.status).toBe("cancelled");

    const b2 = await call<{ id: string }>("bookings.create", owner, {
      leadId,
      unitId: await freeUnit("RF-102"),
      bookedOn: today,
      agreementValue: "1.1 Cr",
    });
    const r2 = await reward(b2.id);
    expect(r2!.status).toBe("earned");
    // The buyer's card counts the friend as booked (and only once).
    const card = await call<LeadReferralData>("referral.lead", agent, { leadId: t.leadId });
    expect(card.own).toMatchObject({ friends: 1, booked: 1 });
    // Agents cannot pay rewards.
    expect(await err(call("referral.rewardPay", agent, { rewardId: r2!.id, paidOn: today }))).toBe(
      "forbidden",
    );
    const list = await call<RewardsData>("referral.rewards", owner, {});
    expect(list.owedCount).toBe(1);
    expect(list.owedPaise).toBe("2500000");
    expect(list.rewards.find((r) => r.id === r2!.id)).toMatchObject({
      referrer: expect.stringContaining("Referrals"),
      friend: "Meera Kapadia",
      unit: "RF-102",
    });
    await call("referral.rewardPay", owner, {
      rewardId: r2!.id,
      paidOn: today,
      reference: "UPI 4471",
    });
    expect(await reward(b2.id)).toMatchObject({ status: "paid", paid_ref: "UPI 4471" });
    expect(await err(call("referral.rewardPay", owner, { rewardId: r2!.id, paidOn: today }))).toBe(
      "validation",
    );
    // Cancelling the booking later keeps the paid reward.
    await call("bookings.cancel", owner, { bookingId: b2.id, reason: "Changed mind" });
    expect((await reward(b2.id))!.status).toBe("paid");
    expect(await audits("referral_reward.earn")).toBe(2);
    expect(await audits("referral_reward.pay")).toBe(1);
    expect(await audits("referral_reward.cancel")).toBe(1);

    const overview = await call<ReferralsData>("referral.list", agent, {});
    const me = overview.referrers.find((r) => r.id === referrerId);
    expect(me).toMatchObject({ friends: 1, booked: 0, paidPaise: "2500000" });
  });

  it("the firm's reward can be a gift; settings are audited", async () => {
    await call("referral.settings", owner, {
      enabled: true,
      kind: "gift",
      amountRupees: 0,
      note: "Gold coin",
    });
    expect(
      await err(call("referral.settings", owner, { enabled: true, kind: "gift", amountRupees: 0 })),
    ).toBe("validation");
    expect(
      await err(
        call("referral.settings", agent, { enabled: false, kind: "cash", amountRupees: 1 }),
      ),
    ).toBe("forbidden");
    const s = await call<ReferralsData>("referral.list", owner, {});
    expect(s.settings).toMatchObject({ kind: "gift", note: "Gold coin" });
    expect(await audits("settings.referral")).toBe(1);
    await call("referral.settings", owner, { enabled: true, kind: "cash", amountRupees: 25000 });
  });
});

describe("switching off", () => {
  it("a switched-off link stops; a new link keeps the code; erasure stops it for good", async () => {
    await call("referral.revoke", agent, { referrerId });
    expect(await referralPage(token)).toBeNull();
    const fresh = await call<{ url: string; code: string }>("referral.link", agent, {
      leadId: t.leadId,
    });
    expect(fresh.code).toBe(code);
    const newToken = fresh.url.split("/r/")[1]!;
    expect(newToken).not.toBe(token);
    expect(await referralPage(newToken)).not.toBeNull();
    const [r] = await rows("SELECT contact_id FROM referrers WHERE id = $1", [referrerId]);
    await withTenant({ tenantId: t.tenantId }, (tx) => eraseReferrer(tx, String(r!.contact_id)));
    expect(await referralPage(newToken)).toBeNull();
    expect(await audits("referral.revoke")).toBe(1);
  });
});
