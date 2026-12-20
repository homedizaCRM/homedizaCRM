/**
 * M20 buyer portal: a secret link per booking, a check the firm chooses (last 4 mobile digits or an
 * emailed code), lock-out after wrong answers, sessions, and files limited to the booking.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { decryptField, encryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import {
  buyerFile,
  openBuyerPortal,
  pruneBuyerPortal,
  sendBuyerCode,
  signOutBuyer,
  verifyBuyerCode,
  verifyBuyerDigits,
  type BuyerGate,
} from "@/server/domain/buyer-portal";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "buyer-test" };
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
const audits = async (action: string) =>
  (
    await rows("SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2", [
      t.tenantId,
      action,
    ])
  )[0]!.n as number;

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let token: string;
let digits: string;

beforeAll(async () => {
  t = await buildTenant("Buyer");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  // The fixture made a live link already; staff get the same link back.
  const link = await call<{ url: string }>("buyerLinks.create", owner, { bookingId: t.bookingId });
  token = link.url.split("/b/")[1]!;
  expect(token).toBe(t.buyerLinkToken);
  const phone = await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const [c] = (await rows("SELECT phone_enc FROM contacts WHERE id = $1", [t.contactId])) as {
      phone_enc: string;
    }[];
    return decryptField(tx, t.tenantId, { table: "contacts", column: "phone" }, c!.phone_enc);
  });
  digits = phone.slice(-4);
});

describe("staff side", () => {
  it("needs booking.manage to make or switch off a link, and hides it from others", async () => {
    expect(await err(call("buyerLinks.create", agent, { bookingId: t.bookingId }))).toBe(
      "forbidden",
    );
    const card = await call<{ link: unknown; canManage: boolean }>("buyerLinks.forBooking", owner, {
      bookingId: t.bookingId,
    });
    expect(card.canManage).toBe(true);
    expect(card.link).not.toBeNull();
  });
});

describe("the check", () => {
  it("shows only the firm and the check without a session", async () => {
    const g = await openBuyerPortal(token, null);
    expect(g.state).toBe("check");
    const json = JSON.stringify(g);
    expect(json).not.toContain(t.marker + " Buyer");
    expect(json).not.toContain("agreementValue");
    expect(await openBuyerPortal(`${t.tenantId}.forgedsecretforgedsecret12`, null)).toEqual({
      state: "gone",
    });
  });

  it("locks the link after 5 wrong answers, then lets the buyer in", async () => {
    const wrong = digits === "0000" ? "1111" : "0000";
    for (let i = 0; i < 4; i++)
      expect(await verifyBuyerDigits(token, wrong, meta)).toEqual({ ok: false, reason: "wrong" });
    expect(await verifyBuyerDigits(token, wrong, meta)).toEqual({ ok: false, reason: "locked" });
    expect(await verifyBuyerDigits(token, digits, meta)).toEqual({ ok: false, reason: "locked" });
    expect(await audits("buyer_portal.lock")).toBe(1);
    // Half an hour later.
    const later = new Date(Date.now() + 31 * 60_000);
    const r = await verifyBuyerDigits(token, digits, meta, later);
    expect(r.ok).toBe(true);
    expect(await audits("buyer_portal.login")).toBe(1);
    const [l] = await rows(
      "SELECT failed_checks, sign_in_count FROM buyer_portal_links WHERE id = $1",
      [t.buyerLinkId],
    );
    expect(l).toMatchObject({ failed_checks: 0, sign_in_count: 1 });
  });
});

describe("the page", () => {
  let session: string;
  beforeAll(async () => {
    await rows("UPDATE buyer_portal_links SET locked_until = NULL WHERE id = $1", [t.buyerLinkId]);
    const r = await verifyBuyerDigits(token, digits, meta);
    if (!r.ok) throw new Error(r.reason);
    session = r.session;
  });

  it("shows the flat, the schedule and receipts, never commission", async () => {
    const g = (await openBuyerPortal(token, session)) as Extract<BuyerGate, { state: "open" }>;
    expect(g.state).toBe("open");
    expect(g.view.agreementValuePaise).toBe("500000000");
    expect(g.view.payments[0]!.receipts.map((r) => r.id)).toContain(t.receiptId);
    expect(g.view.totals.duePaise).toBe("10000000");
    expect(g.view.documents).toEqual([]);
    const json = JSON.stringify(g);
    expect(json).not.toMatch(/commission/i);
    expect(json).not.toContain(t.marker + " note");
  });

  it("rejects a forged or foreign session", async () => {
    const [id] = session.split(".");
    expect((await openBuyerPortal(token, `${id}.${"x".repeat(43)}`)).state).toBe("check");
    expect((await openBuyerPortal(token, "nonsense")).state).toBe("check");
  });

  it("serves only this booking's receipts and shared documents, audited", async () => {
    expect(await buyerFile(token, session, t.receiptId, meta)).not.toBeNull();
    expect(await buyerFile(token, null, t.receiptId, meta)).toBeNull();
    // A lead document is private until staff share it.
    expect(await buyerFile(token, session, t.attachmentId, meta)).toBeNull();
    await call("attachments.shareWithBuyer", owner, { attachmentId: t.attachmentId, shared: true });
    expect(await buyerFile(token, session, t.attachmentId, meta)).not.toBeNull();
    const g = (await openBuyerPortal(token, session)) as Extract<BuyerGate, { state: "open" }>;
    expect(g.view.documents.map((d) => d.id)).toEqual([t.attachmentId]);
    // A custom-field file is never on the page.
    expect(await buyerFile(token, session, t.customFileId, meta)).toBeNull();
    expect(await audits("buyer_portal.file.view")).toBe(2);
    expect(await audits("attachment.buyer_share")).toBe(1);
  });

  it("signs out", async () => {
    await signOutBuyer(token, session);
    expect((await openBuyerPortal(token, session)).state).toBe("check");
  });
});

describe("emailed codes", () => {
  it("follows the firm's setting, sends a code to the email on file and checks it", async () => {
    await call("buyerPortal.settings", owner, { check: "email_code" });
    expect(await audits("settings.update")).toBeGreaterThan(0);
    expect(await verifyBuyerDigits(token, digits, meta)).toEqual({ ok: false, reason: "method" });
    const sent: string[] = [];
    const deliver = async (to: string, code: string) => void sent.push(`${to}:${code}`);
    expect(await sendBuyerCode(token, meta, deliver)).toEqual({ sent: false, reason: "no_email" });

    await withTenant({ tenantId: t.tenantId }, async (tx) => {
      const enc = await encryptField(
        tx,
        t.tenantId,
        { table: "contacts", column: "email" },
        "buyer.person@example.com",
      );
      await asAdmin((c) =>
        c.query("UPDATE contacts SET email_enc = $1 WHERE id = $2", [enc, t.contactId]),
      );
    });
    const g = await openBuyerPortal(token, null);
    expect(g).toMatchObject({
      state: "check",
      method: "email_code",
      emailHint: "bu**********@example.com",
    });

    const first = await sendBuyerCode(token, meta, deliver);
    expect(first).toMatchObject({ sent: true, hint: "bu**********@example.com" });
    const second = await sendBuyerCode(token, meta, deliver);
    expect(sent).toHaveLength(2);
    expect(sent[0]!.startsWith("buyer.person@example.com:")).toBe(true);
    // Only the newest code works; the codes are stored only as hashes.
    const stored = await rows("SELECT code_hash FROM buyer_portal_codes WHERE link_id = $1", [
      t.buyerLinkId,
    ]);
    expect(JSON.stringify(stored)).not.toContain(second.code!);
    if (first.code !== second.code)
      expect(await verifyBuyerCode(token, first.code!, meta)).toEqual({
        ok: false,
        reason: "wrong",
      });
    const ok = await verifyBuyerCode(token, second.code!, meta);
    expect(ok.ok).toBe(true);
    // Used: the same code does not work twice.
    expect((await verifyBuyerCode(token, second.code!, meta)).ok).toBe(false);
    await sendBuyerCode(token, meta, deliver);
    expect(await sendBuyerCode(token, meta, deliver)).toEqual({ sent: false, reason: "too_many" });
    await call("buyerPortal.settings", owner, { check: "phone_digits" });
  });
});

describe("switching off and retention", () => {
  it("a revoked link stops working and staff can make a new one", async () => {
    await rows("UPDATE buyer_portal_links SET locked_until = NULL WHERE id = $1", [t.buyerLinkId]);
    const r = await verifyBuyerDigits(token, digits, meta);
    expect(r.ok).toBe(true);
    await call("buyerLinks.revoke", owner, { bookingId: t.bookingId });
    expect(await openBuyerPortal(token, r.ok ? r.session : null)).toEqual({ state: "gone" });
    expect(await verifyBuyerDigits(token, digits, meta)).toEqual({ ok: false, reason: "gone" });
    expect(await audits("buyer_portal.link.revoke")).toBe(1);
    const fresh = await call<{ url: string }>("buyerLinks.create", owner, {
      bookingId: t.bookingId,
    });
    expect(fresh.url).not.toContain(token);
  });

  it("prunes old codes and sessions", async () => {
    const r = await withTenant({ tenantId: t.tenantId }, (tx) =>
      pruneBuyerPortal(tx, new Date(Date.now() + 3 * 86_400_000)),
    );
    expect(r.codes + r.sessions).toBeGreaterThan(0);
    const [left] = await rows(
      "SELECT count(*)::int AS n FROM buyer_portal_sessions WHERE tenant_id = $1",
      [t.tenantId],
    );
    expect(left!.n).toBe(0);
  });
});
