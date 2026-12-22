/**
 * M28 booking papers: templates, making a paper from a booking (snapshot and number), sending it
 * to the buyer's page, the buyer's code, accepting and declining, withdrawing, cancelling the
 * booking, scope, and erasure.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { decryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import {
  acceptPaper,
  declinePaper,
  paperForBuyer,
  paperHash,
  sendPaperCode,
  withdrawPapersForBooking,
} from "@/server/domain/booking-papers";
import { openBuyerPortal, verifyBuyerDigits, type BuyerGate } from "@/server/domain/buyer-portal";
import { registry } from "@/server/ops/registry";
import type { BookingPapersData, PaperTemplatesData } from "@/server/queries/booking-papers";
import { renderPaperPdf } from "@/server/pdf/booking-paper";
import { financialYear, istDateKey } from "@/lib/format";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "papers-test" };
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
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let token: string;
let session: string;
let paperId: string;
const fy = financialYear(istDateKey(new Date()));
const codes: { channel: string; address: string; code: string }[] = [];
const deliver = async (to: { channel: "sms" | "email"; address: string }, code: string) => {
  codes.push({ ...to, code });
};

beforeAll(async () => {
  t = await buildTenant("Papers");
  other = await buildTenant("PapersOther");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  token = t.buyerLinkToken;
  const phone = await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const [c] = (await rows("SELECT phone_enc FROM contacts WHERE id = $1", [t.contactId])) as {
      phone_enc: string;
    }[];
    return decryptField(tx, t.tenantId, { table: "contacts", column: "phone" }, c!.phone_enc);
  });
  const r = await verifyBuyerDigits(token, phone.slice(-4), meta);
  if (!r.ok) throw new Error(`buyer check failed: ${r.reason}`);
  session = r.session;
});

describe("templates", () => {
  it("starts from the built-in wording, saves versions and refuses unknown placeholders", async () => {
    const before = await call<PaperTemplatesData>("papers.templates", owner, {});
    const bf = before.find((x) => x.kind === "booking_form")!;
    expect(bf.custom).toBe(false);
    expect(bf.body).toContain("{{buyer.name}}");
    // The fixture has its own allotment letter wording.
    expect(before.find((x) => x.kind === "allotment_letter")!.custom).toBe(true);

    expect(
      await err(
        call("papers.template.save", owner, {
          kind: "booking_form",
          body: "Hello {{buyer.pan}}, sign here.",
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("papers.template.save", owner, {
          kind: "booking_form",
          body: "Buyer Aadhaar 2345 6789 0123 confirms {{buyer.name}}.",
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("papers.template.save", agent, {
          kind: "booking_form",
          body: "{{buyer.name}} books {{unit.number}}.",
        }),
      ),
    ).toBe("forbidden");

    const s1 = await call<{ version: number }>("papers.template.save", owner, {
      kind: "booking_form",
      body: "{{buyer.name}} books flat {{unit.number}} for {{booking.value}} ({{booking.value_words}}).\n\nThank you.",
    });
    expect(s1.version).toBe(1);
    const s2 = await call<{ version: number }>("papers.template.save", owner, {
      kind: "booking_form",
      body: "{{buyer.name}} books flat {{unit.number}} for {{booking.value}} ({{booking.value_words}}).\n\nThank you, {{agent.name}}.",
    });
    expect(s2.version).toBe(2);
    const audit = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND action = 'paper_template.update'",
      [t.tenantId],
    );
    expect(audit.length).toBe(2);
  });
});

describe("making and sending", () => {
  it("needs booking.manage and a booking in scope", async () => {
    expect(
      await err(call("papers.create", agent, { bookingId: t.bookingId, kind: "allotment_letter" })),
    ).toBe("forbidden");
    expect(
      await err(
        call("papers.create", owner, { bookingId: other.bookingId, kind: "allotment_letter" }),
      ),
    ).toBe("not_found");
  });

  it("keeps only one live paper of a kind (the fixture's booking form is out)", async () => {
    expect(
      await err(call("papers.create", owner, { bookingId: t.bookingId, kind: "booking_form" })),
    ).toBe("conflict");
    await call("papers.withdraw", owner, { paperId: t.paperId });
  });

  it("snapshots the booking with the firm's wording and a number", async () => {
    const r = await call<{ id: string; number: string }>("papers.create", owner, {
      bookingId: t.bookingId,
      kind: "booking_form",
    });
    paperId = r.id;
    expect(r.number).toBe(`BF/${fy}/0002`);
    const [p] = (await rows(
      "SELECT status, template_version, snapshot FROM booking_papers WHERE id = $1",
      [paperId],
    )) as {
      status: string;
      template_version: number;
      snapshot: { values: Record<string, string>; body: string; payments: unknown[] };
    }[];
    expect(p!.status).toBe("draft");
    expect(p!.template_version).toBe(2);
    expect(p!.snapshot.body).toContain("Thank you, {{agent.name}}");
    expect(p!.snapshot.values["booking.value"]).toBe("₹50,00,000");
    expect(p!.snapshot.values["booking.value_words"]).toBe("Rupees Fifty Lakh only");
    expect(p!.snapshot.values["buyer.name"]).toMatch(/Buyer$/);
    expect(p!.snapshot.payments.length).toBe(1);
    // No phone, email or PAN anywhere in the paper.
    const json = JSON.stringify(p!.snapshot);
    expect(json).not.toMatch(/\+91|@example/);

    // A later change of wording doesn't touch the paper.
    await call("papers.template.reset", owner, { kind: "booking_form" });
    const [again] = (await rows("SELECT snapshot FROM booking_papers WHERE id = $1", [
      paperId,
    ])) as { snapshot: { body: string } }[];
    expect(again!.snapshot.body).toContain("Thank you, {{agent.name}}");
  });

  it("prints a PDF", async () => {
    const [p] = await withTenant({ tenantId: t.tenantId }, (tx) =>
      tx.query.bookingPapers.findMany({ where: (b, { eq }) => eq(b.id, paperId) }),
    );
    const bytes = await renderPaperPdf(
      {
        paper: p!,
        firm: { name: "Papers firm", legalName: null, address: null, city: null },
        by: "Tester",
        at: "22 Dec 2026",
      },
      (k) => k,
    );
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
  });

  it("is not on the buyer's page until sent; sending fixes its fingerprint", async () => {
    let g = (await openBuyerPortal(token, session)) as Extract<BuyerGate, { state: "open" }>;
    expect(g.view.papers.map((x) => x.id)).not.toContain(paperId);
    expect(await paperForBuyer(token, session, paperId, meta)).toBeNull();

    const r = await call<{ emailed: boolean }>("papers.send", owner, { paperId });
    expect(r.emailed).toBe(false);
    const [p] = (await rows(
      "SELECT status, number, kind, snapshot, content_hash FROM booking_papers WHERE id = $1",
      [paperId],
    )) as {
      status: string;
      number: string;
      kind: "booking_form";
      snapshot: never;
      content_hash: string;
    }[];
    expect(p!.status).toBe("sent");
    expect(p!.content_hash).toBe(
      paperHash({ number: p!.number, kind: p!.kind, snapshot: p!.snapshot }),
    );
    expect(await err(call("papers.send", owner, { paperId }))).toBe("conflict");

    g = (await openBuyerPortal(token, session)) as Extract<BuyerGate, { state: "open" }>;
    expect(g.view.papers.map((x) => x.id)).toContain(paperId);
    expect(await paperForBuyer(token, session, paperId, meta)).not.toBeNull();
    // Without a session, or from another firm's link, nothing.
    expect(await paperForBuyer(token, null, paperId, meta)).toBeNull();
    expect(await paperForBuyer(other.buyerLinkToken, session, paperId, meta)).toBeNull();
  });
});

describe("the buyer answers", () => {
  it("sends a code to the mobile, and wrong codes don't accept", async () => {
    const r = await sendPaperCode(token, session, paperId, meta, deliver);
    expect(r).toMatchObject({ sent: true, channel: "sms" });
    expect(codes.at(-1)!.channel).toBe("sms");
    const right = codes.at(-1)!.code;
    const wrong = right === "000000" ? "111111" : "000000";
    expect(await acceptPaper(token, session, paperId, wrong, meta)).toEqual({
      ok: false,
      reason: "wrong",
    });
    // The code is stored only as a hash.
    const [p] = (await rows("SELECT code_hash FROM booking_papers WHERE id = $1", [paperId])) as {
      code_hash: string;
    }[];
    expect(p!.code_hash).not.toContain(right);
    // A code from another session's cookie doesn't work.
    expect(await acceptPaper(token, null, paperId, right, meta)).toEqual({
      ok: false,
      reason: "gone",
    });
  });

  it("limits how many codes are sent", async () => {
    await sendPaperCode(token, session, paperId, meta, deliver);
    await sendPaperCode(token, session, paperId, meta, deliver);
    expect(await sendPaperCode(token, session, paperId, meta, deliver)).toEqual({
      sent: false,
      reason: "too_many",
    });
  });

  it("accepts with the latest code and tells the agent", async () => {
    const code = codes.at(-1)!.code;
    expect(await acceptPaper(token, session, paperId, code, meta)).toEqual({ ok: true });
    const [p] = (await rows(
      "SELECT status, accepted_at, accepted_via, code_hash FROM booking_papers WHERE id = $1",
      [paperId],
    )) as { status: string; accepted_at: Date; accepted_via: string; code_hash: string | null }[];
    expect(p).toMatchObject({ status: "accepted", accepted_via: "sms", code_hash: null });
    expect(await acceptPaper(token, session, paperId, code, meta)).toEqual({
      ok: false,
      reason: "closed",
    });
    const n = await rows(
      "SELECT data FROM notifications WHERE tenant_id = $1 AND kind = 'paper_answered'",
      [t.tenantId],
    );
    expect(n.length).toBe(1);
    const audit = await rows(
      "SELECT action, actor_user_id AS user_id FROM audit_events WHERE tenant_id = $1 AND action = 'booking_paper.accept'",
      [t.tenantId],
    );
    expect(audit).toEqual([{ action: "booking_paper.accept", user_id: null }]);
  });

  it("lets the buyer ask for changes on another paper", async () => {
    const r = await call<{ id: string; number: string }>("papers.create", owner, {
      bookingId: t.bookingId,
      kind: "allotment_letter",
    });
    expect(r.number).toBe(`AL/${fy}/0001`);
    await call("papers.send", owner, { paperId: r.id });
    expect(await declinePaper(token, session, r.id, "Please fix the floor number", meta)).toEqual({
      ok: true,
    });
    const d = await call<BookingPapersData>("papers.forBooking", owner, { bookingId: t.bookingId });
    const row = d.rows.find((x) => x.id === r.id)!;
    expect(row.status).toBe("declined");
    expect(row.declineReason).toBe("Please fix the floor number");
    // A declined paper is closed, so a new one can be made.
    await call("papers.create", owner, { bookingId: t.bookingId, kind: "allotment_letter" });
  });
});

describe("cancel, scope and erasure", () => {
  it("hides papers of bookings out of scope", async () => {
    expect(await err(call("papers.forBooking", owner, { bookingId: other.bookingId }))).toBe(
      "not_found",
    );
    expect(await err(call("papers.withdraw", owner, { paperId: other.paperId }))).toBe("not_found");
  });

  it("withdraws open papers when the booking is cancelled", async () => {
    // The fixture booking has issued invoices, so cancel through the hook it calls.
    const n = await withTenant({ tenantId: other.tenantId }, (tx) =>
      withdrawPapersForBooking(
        tx,
        {
          tenantId: other.tenantId,
          userId: other.ownerCtx.userId,
          kind: "user",
          ip: null,
          userAgent: null,
          requestId: null,
        },
        other.bookingId,
      ),
    );
    expect(n).toBe(1);
    const [p] = (await rows("SELECT status FROM booking_papers WHERE id = $1", [
      other.paperId,
    ])) as {
      status: string;
    }[];
    expect(p!.status).toBe("withdrawn");
  });

  it("erasure takes the buyer's name and reason out of papers, keeping numbers", async () => {
    const [c] = (await rows("SELECT name FROM contacts WHERE id = $1", [t.contactId])) as {
      name: string;
    }[];
    await call("dataRequests.erase", owner, { id: t.erasureRequestId, confirm: "ERASE" });
    const ps = (await rows(
      "SELECT number, snapshot->'values'->>'buyer.name' AS name, decline_reason FROM booking_papers WHERE lead_id = $1",
      [t.leadId],
    )) as { number: string; name: string; decline_reason: string | null }[];
    expect(ps.length).toBeGreaterThan(2);
    for (const p of ps) {
      expect(p.name).not.toBe(c!.name);
      expect(p.decline_reason).toBeNull();
    }
  });
});
