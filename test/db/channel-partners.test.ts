/**
 * M19 channel partner portal: registrations protect a partner's claim on a buyer, bookings inside
 * the window create a payout at the partner's rate, and each side sees only what it should.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { memberships, units } from "@/server/db/schema";
import { encryptMemberEmail } from "@/server/domain/tenancy";
import { registry } from "@/server/ops/registry";
import { resolvePermissions } from "@/server/policy";
import type { PartnerHome } from "@/server/queries/channel-partners";
import { istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, signUp, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "channel-test" };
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
const DAY = 86_400_000;

let t: TenantWorld;
let owner: TenantContext;
let accounts: TenantContext;
let cp: TenantContext;
let cp2: TenantContext;
const today = istDateKey(new Date());

async function member(role: "channel_partner" | "accounts", name: string) {
  const u = await signUp(
    `${name.toLowerCase().replace(/\s+/g, ".")}.${Date.now()}@example.com`,
    name,
  );
  await withTenant({ tenantId: t.tenantId, userId: t.ownerUserId }, async (tx) =>
    tx.insert(memberships).values({
      id: uuidv7(),
      tenantId: t.tenantId,
      userId: u.userId,
      role,
      emailEnc: await encryptMemberEmail(tx, t.tenantId, u.email),
    }),
  );
  return (await loadTenantContext(
    t.tenantId,
    { userId: u.userId, userName: name, email: u.email, sessionId: u.sessionId },
    meta,
  ))!;
}

const buyer = (name: string, phone: string) => ({
  contact: { name, phone },
  lead: { budgetMin: "80 L", budgetMax: "1 Cr", bhk: [3] },
  consent: { source: "channel_partner", purposes: ["servicing"], confirmed: true },
});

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

beforeAll(async () => {
  t = await buildTenant("Channel");
  owner = t.ownerCtx;
  accounts = await member("accounts", "Accounts Person");
  cp = await member("channel_partner", "Kiran Broker");
  cp2 = await member("channel_partner", "Other Broker");
  await call("channelPartners.saveProfile", owner, {
    userId: cp.userId,
    firmName: "Navrangpura Homes",
    reraNumber: "AG/GJ/AHMEDABAD/AAA00123",
    payoutPercent: "1.5",
  });
});

describe("registering a buyer", () => {
  it("protects the partner's claim for the firm's window and audits it", async () => {
    await call("channelPartners.settings", owner, { protectionDays: 60 });
    const r = await call<{ leadId: string }>(
      "leads.register",
      cp,
      buyer("Asha Patel", "9825061111"),
    );
    const [reg] = await rows(
      "SELECT partner_user_id, protected_until, registered_at FROM channel_partner_registrations WHERE lead_id = $1",
      [r.leadId],
    );
    expect(reg!.partner_user_id).toBe(cp.userId);
    const days =
      (new Date(String(reg!.protected_until)).getTime() -
        new Date(String(reg!.registered_at)).getTime()) /
      DAY;
    expect(days).toBe(60);
    const [a] = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND entity_id = $2 AND action = 'channel_registration.create'",
      [t.tenantId, r.leadId],
    );
    expect(a).toBeTruthy();
    // A second partner cannot take the same buyer, and is not told who has them.
    expect(await err(call("leads.register", cp2, buyer("Asha P", "9825061111")))).toBe(
      "validation",
    );
    // Staff see the claim on the lead; the partner does not get the firm's claim details.
    const staff = await call<{ firmName: string; state: string }>(
      "channelRegistrations.forLead",
      owner,
      { leadId: r.leadId },
    );
    expect(staff).toMatchObject({ firmName: "Navrangpura Homes", state: "protected" });
    expect(await call("channelRegistrations.forLead", cp, { leadId: r.leadId })).toBeNull();
    await call("channelPartners.settings", owner, { protectionDays: 90 });
  });

  it("only Owner and Admin manage partners; partners cannot release their own claims", async () => {
    const r = await call<{ leadId: string }>(
      "leads.register",
      cp,
      buyer("Bina Shah", "9825062222"),
    );
    const [reg] = await rows("SELECT id FROM channel_partner_registrations WHERE lead_id = $1", [
      r.leadId,
    ]);
    for (const ctx of [cp, accounts])
      expect(
        await err(call("channelRegistrations.release", ctx, { id: reg!.id, reason: "No" })),
      ).toBe("forbidden");
    expect(await err(call("channelPartners.list", cp, {}))).toBe("forbidden");
    expect(await err(call("channelPayouts.list", cp, {}))).toBe("forbidden");
    // A sales manager reads the lead but cannot manage partners.
    const manager = {
      ...owner,
      role: "sales_manager" as const,
      permissions: resolvePermissions("sales_manager", [], []),
    };
    expect(
      await err(
        call("channelPartners.saveProfile", manager, {
          userId: cp.userId,
          firmName: "X",
          reraNumber: "",
          payoutPercent: "5",
        }),
      ),
    ).toBe("forbidden");
    // Release and extend are audited.
    const ext = await call<{ protectedUntil: Date }>("channelRegistrations.extend", owner, {
      id: reg!.id,
    });
    expect(ext.protectedUntil.getTime()).toBeGreaterThan(Date.now() + 100 * DAY);
    await call("channelRegistrations.release", owner, { id: reg!.id, reason: "Came to us first" });
    const actions = (
      await rows(
        "SELECT action FROM audit_events WHERE tenant_id = $1 AND entity_id = $2 ORDER BY id",
        [t.tenantId, r.leadId],
      )
    ).map((x) => x.action);
    expect(actions).toEqual(
      expect.arrayContaining(["channel_registration.extend", "channel_registration.release"]),
    );
    // A released claim earns nothing.
    const unitId = await freeUnit("CH-201");
    await call("bookings.create", owner, {
      leadId: r.leadId,
      unitId,
      bookedOn: today,
      agreementValue: "90 L",
    });
    const [p] = await rows(
      "SELECT count(*)::int AS n FROM channel_partner_payouts p JOIN bookings b ON b.id = p.booking_id WHERE b.lead_id = $1",
      [r.leadId],
    );
    expect(p!.n).toBe(0);
  });
});

describe("payouts", () => {
  it("a confirmed booking pays the partner; changes, cancellation and payment follow", async () => {
    const r = await call<{ leadId: string }>(
      "leads.register",
      cp,
      buyer("Chirag Mehta", "9825063333"),
    );
    // Tentative: nothing yet.
    const unitId = await freeUnit("CH-301");
    const b = await call<{ id: string }>("bookings.create", owner, {
      leadId: r.leadId,
      unitId,
      bookedOn: today,
      agreementValue: "1 Cr",
      tentative: true,
    });
    const payout = async () =>
      (
        await rows(
          "SELECT id, status, payout_bps, amount_paise::text AS amount FROM channel_partner_payouts WHERE booking_id = $1",
          [b.id],
        )
      )[0];
    expect(await payout()).toBeUndefined();
    await call("bookings.setStage", owner, { bookingId: b.id, stage: "booked" });
    // 1.5 % of 1 Cr = 1.5 L = 1,50,000 rupees.
    expect(await payout()).toMatchObject({ status: "due", payout_bps: 150, amount: "15000000" });
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'partner_payout'",
      [cp.userId],
    );
    expect(n!.n).toBe(1);
    // A new agreement value reprices a payout that is still due.
    await call("bookings.update", owner, {
      bookingId: b.id,
      agreementValue: "1.2 Cr",
      commissionPercent: "2",
      bookedOn: today,
    });
    expect((await payout())!.amount).toBe("18000000");
    // The partner sees the payout on their home, not other partners' buyers.
    const home = await call<PartnerHome>("channelPortal.home", cp, {});
    expect(home.payouts.map((p) => p.buyer)).toContain("Chirag Mehta");
    expect(home.buyers.find((x) => x.buyer === "Chirag Mehta")!.state).toBe("booked");
    expect(home.kpi.duePaise).toBe(18000000n);
    const other = await call<PartnerHome>("channelPortal.home", cp2, {});
    expect(other.buyers).toEqual([]);
    expect(other.payouts).toEqual([]);
    // Accounts pays it; a paid payout cannot change.
    const id = String((await payout())!.id);
    expect(
      await err(call("channelPayouts.markPaid", cp, { id, paidOn: today, reference: "X" })),
    ).toBe("forbidden");
    await call("channelPayouts.markPaid", accounts, { id, paidOn: today, reference: "UTR123456" });
    expect((await payout())!.status).toBe("paid");
    expect(await err(call("channelPayouts.setRate", owner, { id, payoutPercent: "2" }))).toBe(
      "validation",
    );
    const list = await call<{ rows: { id: string; firmName: string }[] }>(
      "channelPayouts.list",
      accounts,
      {},
    );
    expect(list.rows.find((x) => x.id === id)?.firmName).toBe("Navrangpura Homes");
    // Cancelling the booking keeps a paid payout on record.
    await call("bookings.cancel", owner, { bookingId: b.id, reason: "Buyer withdrew" });
    expect((await payout())!.status).toBe("paid");
  });

  it("cancels an unpaid payout with the booking", async () => {
    const r = await call<{ leadId: string }>(
      "leads.register",
      cp,
      buyer("Dev Joshi", "9825064444"),
    );
    const b = await call<{ id: string }>("bookings.create", owner, {
      leadId: r.leadId,
      unitId: await freeUnit("CH-401"),
      bookedOn: today,
      agreementValue: "80 L",
    });
    await call("bookings.cancel", owner, { bookingId: b.id, reason: "Loan refused" });
    const [p] = await rows("SELECT status FROM channel_partner_payouts WHERE booking_id = $1", [
      b.id,
    ]);
    expect(p!.status).toBe("cancelled");
  });

  it("counts a booking on the buyer's later direct enquiry, but not after the window", async () => {
    const r = await call<{ leadId: string; contactId: string }>(
      "leads.register",
      cp,
      buyer("Esha Rao", "9825065555"),
    );
    // The buyer walks in directly later: a second lead on the same person.
    const direct = await call<{ leadId: string }>("leads.create", owner, {
      contact: { name: "Esha Rao" },
      lead: {},
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
      existingContactId: r.contactId,
    });
    const b = await call<{ id: string }>("bookings.create", owner, {
      leadId: direct.leadId,
      unitId: await freeUnit("CH-501"),
      bookedOn: today,
      agreementValue: "70 L",
    });
    const [p] = await rows(
      "SELECT partner_user_id FROM channel_partner_payouts WHERE booking_id = $1",
      [b.id],
    );
    expect(p!.partner_user_id).toBe(cp.userId);

    // An expired claim earns nothing.
    const late = await call<{ leadId: string }>(
      "leads.register",
      cp,
      buyer("Farah Khan", "9825066666"),
    );
    await rows(
      "UPDATE channel_partner_registrations SET registered_at = now() - interval '100 days', protected_until = now() - interval '10 days' WHERE lead_id = $1",
      [late.leadId],
    );
    const b2 = await call<{ id: string }>("bookings.create", owner, {
      leadId: late.leadId,
      unitId: await freeUnit("CH-502"),
      bookedOn: today,
      agreementValue: "70 L",
    });
    const [none] = await rows(
      "SELECT count(*)::int AS n FROM channel_partner_payouts WHERE booking_id = $1",
      [b2.id],
    );
    expect(none!.n).toBe(0);
    const home = await call<PartnerHome>("channelPortal.home", cp, {});
    expect(home.buyers.find((x) => x.buyer === "Farah Khan")!.state).toBe("expired");
  });

  it("lists partners with their numbers for the firm", async () => {
    const list = await call<{
      protectionDays: number;
      partners: { userId: string; firmName: string | null; registered: number }[];
    }>("channelPartners.list", owner, {});
    expect(list.protectionDays).toBe(90);
    const mine = list.partners.find((p) => p.userId === cp.userId)!;
    expect(mine.firmName).toBe("Navrangpura Homes");
    expect(mine.registered).toBeGreaterThanOrEqual(5);
    expect(list.partners.find((p) => p.userId === cp2.userId)!.firmName).toBeNull();
  });
});
