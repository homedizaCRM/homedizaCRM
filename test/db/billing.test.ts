/**
 * M10: billing. Trial on signup, quote and GST split, stub payment and invoice numbering, the PDF,
 * read-only after grace (and what stays allowed), the nightly sweep (renewal, notices), the Razorpay
 * webhook's tenant binding, and the platform view (admins only, signed firm tokens, audited).
 */
import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/billing/invoices/[id]/pdf/route";
import { applyRazorpayEvent, billingSweep } from "@/server/billing";
import { razorpaySignatureOk, razorpayWebhook } from "@/server/billing/provider";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { signFirmToken, verifyFirmToken } from "@/server/crypto/firm-token";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";
import { financialYear } from "@/lib/format";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "billing-test" };
const call = <T = unknown>(name: string, ctx: unknown, input: unknown) =>
  registry.get(name)!.invoke(ctx as TenantContext, input) as Promise<T>;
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
const reload = async (t: TenantWorld) =>
  (await loadTenantContext(
    t.tenantId,
    {
      userId: t.ownerUserId,
      userName: `${t.marker} Owner`,
      email: t.ownerEmail,
      sessionId: t.ownerSessionId,
    },
    meta,
  ))!;
const setPlan = (tenantId: string, set: string, args: unknown[] = []) =>
  rows(`UPDATE subscriptions SET ${set} WHERE tenant_id = $1`, [tenantId, ...args]);
const DAY = 86_400_000;

type Overview = {
  seats: number;
  pricePerSeatPaise: bigint;
  quote: { taxablePaise: bigint; cgstPaise: bigint; sgstPaise: bigint; igstPaise: bigint };
  invoices: { id: string; number: string }[];
};
type Paid = { status: "paid"; invoiceId: string; number: string };

let a: TenantWorld;
let b: TenantWorld;

beforeAll(async () => {
  a = await buildTenant("BillA");
  b = await buildTenant("BillB");
});

describe("trial and quote", () => {
  it("a new firm starts on a 14-day trial", async () => {
    const ctx = await reload(a);
    expect(ctx.billing.phase).toBe("trial");
    expect(ctx.billing.readOnly).toBe(false);
    expect(ctx.billing.daysLeft).toBeGreaterThanOrEqual(13);
    expect(ctx.billing.daysLeft).toBeLessThanOrEqual(14);
  });

  it("quotes seats × ₹499 with CGST + SGST inside Gujarat", async () => {
    const o = await call<Overview>("billing.overview", a.ownerCtx, {});
    expect(o.pricePerSeatPaise).toBe(49_900n);
    expect(o.quote.taxablePaise).toBe(BigInt(o.seats) * 49_900n);
    expect(o.quote.igstPaise).toBe(0n);
    expect(o.quote.cgstPaise + o.quote.sgstPaise).toBe((o.quote.taxablePaise * 18n) / 100n);
  });

  it("channel partners are not billed", async () => {
    const [r] = await rows(
      `SELECT count(*) FILTER (WHERE role <> 'channel_partner')::int AS paid FROM memberships
       WHERE tenant_id = $1 AND status = 'active'`,
      [a.tenantId],
    );
    const o = await call<Overview>("billing.overview", a.ownerCtx, {});
    expect(o.seats).toBe(Math.max(1, Number(r!.paid)));
  });
});

describe("paying (stub)", () => {
  let first: Paid;

  it("pays during the trial; the paid month starts when the trial ends", async () => {
    const [before] = await rows("SELECT trial_ends_at FROM subscriptions WHERE tenant_id=$1", [
      a.tenantId,
    ]);
    first = await call<Paid>("billing.pay", await reload(a), {});
    expect(first.status).toBe("paid");
    expect(first.number).toMatch(new RegExp(`^HDZ/${financialYear(new Date())}/\\d{4}$`));
    const [sub] = await rows(
      "SELECT status, current_period_end FROM subscriptions WHERE tenant_id=$1",
      [a.tenantId],
    );
    expect(sub!.status).toBe("active");
    expect((sub!.current_period_end as Date).getTime()).toBeGreaterThan(
      (before!.trial_ends_at as Date).getTime() + 27 * DAY,
    );
    const audit = await rows(
      "SELECT 1 FROM audit_events WHERE tenant_id=$1 AND action='billing.pay'",
      [a.tenantId],
    );
    expect(audit).toHaveLength(1);
  });

  it("refuses to charge a firm that is already paid up", async () => {
    expect(await err(call("billing.pay", await reload(a), {}))).toBe("conflict");
  });

  it("numbers invoices in one series across firms", async () => {
    const second = await call<Paid>("billing.pay", await reload(b), {});
    const n = (s: string) => Number(s.split("/").pop());
    expect(n(second.number)).toBeGreaterThan(n(first.number));
  });

  it("the invoice PDF is the firm's own; another firm's id is not found", async () => {
    const pdf = await call<string>("billing.invoicePdf", a.ownerCtx, { id: first.invoiceId });
    expect(pdf.startsWith("%PDF")).toBe(true);
    expect(await err(call("billing.invoicePdf", b.ownerCtx, { id: first.invoiceId }))).toBe(
      "not_found",
    );
    const audit = await rows(
      "SELECT 1 FROM audit_events WHERE tenant_id=$1 AND action='billing.invoice_pdf'",
      [a.tenantId],
    );
    expect(audit.length).toBeGreaterThan(0);
  });

  it("issued invoices cannot be changed by the app role", async () => {
    // FORCE RLS + no UPDATE grant: covered at SQL level in test/isolation/sql.test.ts.
    const o = await call<Overview>("billing.overview", a.ownerCtx, {});
    expect(o.invoices.map((i) => i.id)).toContain(first.invoiceId);
  });
});

describe("grace and read-only", () => {
  let c: TenantWorld;
  beforeAll(async () => {
    c = await buildTenant("BillC");
  });

  it("after the trial: 7 days' grace with everything still working", async () => {
    await setPlan(c.tenantId, "trial_ends_at = now() - interval '2 days'");
    const ctx = await reload(c);
    expect(ctx.billing.phase).toBe("grace");
    expect(ctx.billing.readOnly).toBe(false);
    await call("notes.add", ctx, { leadId: c.leadId, body: "Still working in grace" });
  });

  it("after grace: read-only. Changes are refused; reads, exports and paying still work", async () => {
    await setPlan(c.tenantId, "trial_ends_at = now() - interval '10 days'");
    const ctx = await reload(c);
    expect(ctx.billing.phase).toBe("read_only");
    expect(await err(call("notes.add", ctx, { leadId: c.leadId, body: "Blocked" }))).toBe(
      "read_only",
    );
    // Reads still work.
    await call("billing.overview", ctx, {});
    // Data-protection requests must still be honoured.
    await call("dataRequests.create", ctx, {
      kind: "access",
      channel: "email",
      receivedOn: new Date().toISOString().slice(0, 10),
      leadId: c.leadId,
    });
    // Paying is the way out.
    const paid = await call<Paid>("billing.pay", ctx, {});
    expect(paid.status).toBe("paid");
    const after = await reload(c);
    expect(after.billing.phase).toBe("active");
    await call("notes.add", after, { leadId: c.leadId, body: "Back on" });
  });

  it("a free (comped) firm is never restricted", async () => {
    await setPlan(
      c.tenantId,
      "status='comped', current_period_end = now() - interval '90 days', trial_ends_at = now() - interval '90 days'",
    );
    const ctx = await reload(c);
    expect(ctx.billing.phase).toBe("comped");
    await call("notes.add", ctx, { leadId: c.leadId, body: "Free plan" });
  });
});

describe("nightly sweep", () => {
  it("renews a stub plan whose month has ended, once", async () => {
    await setPlan(a.tenantId, "current_period_end = now() - interval '1 hour'");
    const r = await billingSweep(a.tenantId);
    expect(r.renewed).toBe(1);
    const [sub] = await rows("SELECT current_period_end FROM subscriptions WHERE tenant_id=$1", [
      a.tenantId,
    ]);
    expect((sub!.current_period_end as Date).getTime()).toBeGreaterThan(Date.now() + 25 * DAY);
    expect((await billingSweep(a.tenantId)).renewed).toBe(0);
    const audit = await rows(
      "SELECT 1 FROM audit_events WHERE tenant_id=$1 AND action='billing.renew'",
      [a.tenantId],
    );
    expect(audit).toHaveLength(1);
  });

  it("reminds the owner when payment is due, without repeating", async () => {
    await setPlan(
      b.tenantId,
      "status='past_due', current_period_end = now() - interval '1 day', provider='razorpay'",
    );
    const r1 = await billingSweep(b.tenantId);
    expect(r1.notices).toBe(1);
    const n = await rows(
      "SELECT user_id FROM notifications WHERE tenant_id=$1 AND kind='billing' AND data->>'notice'='grace'",
      [b.tenantId],
    );
    expect(n.map((x) => x.user_id)).toContain(b.ownerUserId);
    expect(n.map((x) => x.user_id)).not.toContain(b.agentUserId);
    expect((await billingSweep(b.tenantId)).notices).toBe(0);
  });
});

describe("Razorpay webhook", () => {
  const event = (tenantId: string, subId: string, paymentId: string) =>
    razorpayWebhook.parse({
      event: "subscription.charged",
      payload: {
        subscription: {
          entity: {
            id: subId,
            status: "active",
            quantity: 3,
            current_start: Math.floor(Date.now() / 1000),
            current_end: Math.floor((Date.now() + 30 * DAY) / 1000),
            notes: { tenant_id: tenantId },
          },
        },
        payment: { entity: { id: paymentId, amount: 176_646 } },
      },
    });

  beforeAll(async () => {
    await setPlan(b.tenantId, "provider_subscription_id = $2", [`sub_${b.marker}`]);
  });

  it("checks the HMAC signature over the raw body", () => {
    const secret = "test-webhook-secret-123";
    const raw = '{"event":"subscription.charged"}';
    const sig = createHmac("sha256", secret).update(raw).digest("hex");
    expect(razorpaySignatureOk(secret, raw, sig)).toBe(true);
    expect(razorpaySignatureOk(secret, `${raw} `, sig)).toBe(false);
    expect(razorpaySignatureOk(secret, raw, "0".repeat(64))).toBe(false);
    expect(razorpaySignatureOk(undefined, raw, sig)).toBe(false);
  });

  it("an event naming one firm but another firm's subscription does nothing", async () => {
    const r = await applyRazorpayEvent(event(a.tenantId, `sub_${b.marker}`, "pay_x1"), "evt_x1");
    expect(r.applied).toBe(false);
    expect(await rows("SELECT 1 FROM billing_invoices WHERE provider_payment_id='pay_x1'")).toEqual(
      [],
    );
  });

  it("a matching event records the payment once", async () => {
    const e = event(b.tenantId, `sub_${b.marker}`, `pay_${b.marker}`);
    expect((await applyRazorpayEvent(e, `evt_${b.marker}`)).applied).toBe(true);
    expect((await applyRazorpayEvent(e, `evt_${b.marker}`)).applied).toBe(false);
    const inv = await rows(
      "SELECT tenant_id, seats FROM billing_invoices WHERE provider_payment_id=$1",
      [`pay_${b.marker}`],
    );
    expect(inv).toEqual([{ tenant_id: b.tenantId, seats: 3 }]);
    const [sub] = await rows("SELECT status FROM subscriptions WHERE tenant_id=$1", [b.tenantId]);
    expect(sub!.status).toBe("active");
  });
});

describe("platform view", () => {
  type Firm = { token: string; name: string; phase: string };

  it("is not found for anyone who is not a platform admin", async () => {
    expect(await err(call("platform.firms", a.ownerUserCtx, {}))).toBe("not_found");
    expect(
      await err(
        call("platform.extendTrial", a.ownerUserCtx, {
          firm: signFirmToken(a.ownerUserId, b.tenantId),
          days: 7,
        }),
      ),
    ).toBe("not_found");
  });

  it("lists firms for an admin and changes one only with a token signed for that admin", async () => {
    await rows("INSERT INTO platform_admins (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [
      a.ownerUserId,
    ]);
    const firms = await call<Firm[]>("platform.firms", a.ownerUserCtx, {});
    const fresh = await buildTenant("BillD");
    const listed = await call<Firm[]>("platform.firms", a.ownerUserCtx, {});
    expect(listed.length).toBeGreaterThan(firms.length - 1);
    const d = listed.find((f) => f.name === `${fresh.marker} Homes`)!;
    expect(d.phase).toBe("trial");
    // A token issued to someone else is refused.
    expect(
      await err(
        call("platform.extendTrial", a.ownerUserCtx, {
          firm: signFirmToken(b.ownerUserId, fresh.tenantId),
          days: 7,
        }),
      ),
    ).toBe("not_found");
    await call("platform.extendTrial", a.ownerUserCtx, { firm: d.token, days: 7 });
    const [sub] = await rows("SELECT trial_ends_at FROM subscriptions WHERE tenant_id=$1", [
      fresh.tenantId,
    ]);
    expect((sub!.trial_ends_at as Date).getTime()).toBeGreaterThan(Date.now() + 20 * DAY);
    await call("platform.setComped", a.ownerUserCtx, { firm: d.token, comped: true });
    const audit = await rows(
      "SELECT action, actor_user_id FROM audit_events WHERE tenant_id=$1 AND action LIKE 'platform.%' ORDER BY at",
      [fresh.tenantId],
    );
    expect(audit).toEqual([
      { action: "platform.trial_extend", actor_user_id: a.ownerUserId },
      { action: "platform.comp", actor_user_id: a.ownerUserId },
    ]);
    await rows("DELETE FROM platform_admins WHERE user_id=$1", [a.ownerUserId]);
  });

  it("firm tokens: forged, expired or re-addressed tokens are refused", () => {
    const tok = signFirmToken(a.ownerUserId, b.tenantId);
    expect(verifyFirmToken(a.ownerUserId, tok)).toBe(b.tenantId);
    expect(verifyFirmToken(b.ownerUserId, tok)).toBeNull();
    expect(verifyFirmToken(a.ownerUserId, tok.replace(b.tenantId, a.tenantId))).toBeNull();
    expect(verifyFirmToken(a.ownerUserId, tok, Date.now() + 2 * 3_600_000)).toBeNull();
    expect(verifyFirmToken(a.ownerUserId, "nonsense")).toBeNull();
  });
});
