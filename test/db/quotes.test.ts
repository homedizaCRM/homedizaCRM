/**
 * M26 cost sheets and quotes: the maths, the saved snapshot and its number, the buyer's link,
 * sending, withdrawing, a booking settling the quote, scope and retention.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { openQuote, pruneQuotes } from "@/server/domain/quotes";
import { registry } from "@/server/ops/registry";
import type { LeadQuotesData, QuoteDetailData } from "@/server/queries/quotes";
import { financialYear, istDateKey } from "@/lib/format";
import { buildQuote } from "@/lib/quotes";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "quotes-test" };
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
let quoteId: string;
let url: string;
const token = () => url.split("/q/")[1]!;

beforeAll(async () => {
  t = await buildTenant("Quotes");
  owner = t.ownerCtx;
});

describe("the cost sheet maths", () => {
  it("takes the discount off the basic price, and taxes the agreement value", () => {
    const b = buildQuote(
      { source: "price", pricePaise: 50_00_000_00n },
      {
        discountPaise: 1_00_000_00n,
        gstBps: 500,
        stampDutyBps: 490,
        registrationBps: 100,
        extras: [{ label: "Legal", amountPaise: 15_000_00n }],
      },
    );
    expect(b.agreementPaise).toBe("490000000");
    expect(b.gstPaise).toBe("24500000");
    expect(b.stampDutyPaise).toBe("24010000");
    expect(b.registrationPaise).toBe("4900000");
    expect(b.totalPaise).toBe(
      String(49_00_000_00 + 2_45_000_00 + 2_40_100_00 + 49_000_00 + 15_000_00),
    );
    // A discount never takes the price below zero.
    const z = buildQuote(
      { source: "price", pricePaise: 100_00n },
      { discountPaise: 500_00n, gstBps: 0, stampDutyBps: 0, registrationBps: 0, extras: [] },
    );
    expect(z.discountPaise).toBe("10000");
    expect(z.totalPaise).toBe("0");
  });
});

describe("making a quote", () => {
  it("previews from the project's price list", async () => {
    const p = await call<{
      breakdown: { source: string; basicPaise: string; agreementPaise: string };
    }>("quotes.preview", owner, { leadId: t.leadId, unitId: t.unitId });
    // 800 sq ft carpet × ₹6,000.
    expect(p.breakdown.source).toBe("sheet");
    expect(p.breakdown.basicPaise).toBe("480000000");
    expect(p.breakdown.agreementPaise).toBe("480000000");
  });

  it("saves a numbered snapshot with a timeline entry and an audit record", async () => {
    const r = await call<{ id: string; number: string; url: string }>("quotes.create", owner, {
      leadId: t.leadId,
      unitId: t.unitId,
      discount: "1 L",
      womanBuyer: true,
      extras: [{ label: "Maintenance deposit", amount: "50,000" }],
      validDays: 15,
      note: "Includes one covered parking",
    });
    quoteId = r.id;
    url = r.url;
    // The fixture already has QT/2026-27/0001.
    expect(r.number).toBe(`QT/${financialYear(istDateKey(new Date()))}/0002`);
    expect(r.url).toContain("/q/");
    const d = await call<QuoteDetailData>("quotes.detail", owner, { quoteId });
    const b = d.quote.breakdown;
    expect(b.agreementPaise).toBe("470000000");
    expect(b.registrationBps).toBe(0);
    expect(b.registrationPaise).toBe("0");
    expect(b.extras).toEqual([{ label: "Maintenance deposit", amountPaise: "5000000" }]);
    expect(d.quote.totalPaise).toBe(
      470_000_000n + BigInt(b.gstPaise) + BigInt(b.stampDutyPaise) + 5_000_000n,
    );
    expect(d.url).toBe(url);
    const [a] = await rows(
      "select count(*)::int n from activities where tenant_id = $1 and kind = 'quote' and lead_id = $2",
      [t.tenantId, t.leadId],
    );
    expect(a!.n).toBe(1);
    const [au] = await rows(
      "select after from audit_events where tenant_id = $1 and action = 'quote.create' and entity_id = $2",
      [t.tenantId, quoteId],
    );
    expect((au!.after as Record<string, string>).discountPaise).toBe("10000000");
    const list = await call<LeadQuotesData>("quotes.forLead", owner, { leadId: t.leadId });
    expect(list.rows[0]!.id).toBe(quoteId);
  });

  it("refuses rentals, Aadhaar-shaped text and bad rates", async () => {
    expect(
      await err(call("quotes.preview", owner, { leadId: t.leadId, unitId: t.rentalUnitId })),
    ).toBe("not_found");
    expect(
      await err(
        call("quotes.create", owner, {
          leadId: t.leadId,
          unitId: t.unitId,
          note: "2345 6789 0123",
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("quotes.preview", owner, { leadId: t.leadId, unitId: t.unitId, gstPercent: "40" }),
      ),
    ).toBe("validation");
  });
});

describe("the buyer's link", () => {
  it("shows the cost sheet without contact details, and counts views", async () => {
    const o = await openQuote(token());
    expect(o.state).toBe("open");
    if (o.state !== "open") return;
    expect(o.quote.number).toMatch(/^QT\//);
    expect(o.buyerFirstName).toBe("Quotes");
    const text = JSON.stringify(o, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
    expect(text).not.toContain("phone");
    expect(text).not.toContain("@");
    const [q] = await rows("select view_count from quotes where id = $1", [quoteId]);
    expect(q!.view_count).toBe(1);
    expect((await openQuote(`${t.tenantId}.not-the-right-secret-at-all`)).state).toBe("gone");
    expect((await openQuote("garbage")).state).toBe("gone");
  });
});

describe("sending", () => {
  it("needs an email address, and WhatsApp consent", async () => {
    expect(await err(call("quotes.send", owner, { via: "email", quoteId }))).toBe("validation");
    expect(
      await err(call("quotes.send", owner, { via: "whatsapp", quoteId, templateId: t.templateId })),
    ).toBe("validation");
  });

  it("sends from the firm's WhatsApp once the buyer agreed", async () => {
    await call("consents.add", owner, {
      contactId: t.contactId,
      source: "call",
      purposes: ["whatsapp"],
      confirmed: true,
    });
    await call("quotes.send", owner, { via: "whatsapp", quoteId, templateId: t.templateId });
    const [q] = await rows("select sent_at from quotes where id = $1", [quoteId]);
    expect(q!.sent_at).not.toBeNull();
    const [m] = await rows(
      "select count(*)::int n from messages where tenant_id = $1 and lead_id = $2",
      [t.tenantId, t.leadId],
    );
    expect(m!.n).toBeGreaterThan(0);
  });
});

describe("scope", () => {
  it("is out of reach for someone who can't see the lead", async () => {
    await rows("delete from team_members where tenant_id = $1 and user_id = $2", [
      t.tenantId,
      t.agentUserId,
    ]);
    await rows("delete from user_grants where tenant_id = $1 and user_id = $2", [
      t.tenantId,
      t.agentUserId,
    ]);
    const agent = (await loadTenantContext(
      t.tenantId,
      { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
      meta,
    ))!;
    const [lead] = await rows("select owner_id from leads where id = $1", [t.leadId]);
    if (lead!.owner_id === t.agentUserId) return;
    expect(await err(call("quotes.detail", agent, { quoteId }))).toBe("not_found");
    expect(await err(call("quotes.withdraw", agent, { quoteId }))).toBe("not_found");
  });
});

describe("booking and withdrawing", () => {
  it("a booking for the same flat settles the quote and its link stops", async () => {
    const second = await call<{ id: string; url: string }>("quotes.create", owner, {
      leadId: t.leadId,
      unitId: t.unitId,
    });
    await call("quotes.withdraw", owner, { quoteId: second.id });
    expect((await openQuote(second.url.split("/q/")[1]!)).state).toBe("gone");
    expect(await err(call("quotes.withdraw", owner, { quoteId: second.id }))).toBe("validation");

    await call("bookings.create", owner, {
      leadId: t.leadId,
      unitId: t.unitId,
      bookedOn: istDateKey(new Date()),
      agreementValue: "47 L",
    });
    const [q] = await rows("select status, booking_id, token_hash from quotes where id = $1", [
      quoteId,
    ]);
    expect(q!.status).toBe("booked");
    expect(q!.booking_id).not.toBeNull();
    expect(q!.token_hash).toBeNull();
    expect((await openQuote(token())).state).toBe("gone");
    const [w] = await rows("select status from quotes where id = $1", [second.id]);
    expect(w!.status).toBe("withdrawn");
  });
});

describe("retention", () => {
  it("deletes quotes that never became a booking two years after they expired", async () => {
    await rows("update quotes set valid_till = '2023-01-01' where tenant_id = $1", [t.tenantId]);
    const gone = await withTenant({ tenantId: t.tenantId }, (tx) => pruneQuotes(tx));
    expect(gone).toBeGreaterThanOrEqual(1);
    const left = await rows("select status from quotes where tenant_id = $1", [t.tenantId]);
    // Both open quotes for that flat (the fixture's and ours) were settled by the booking.
    expect(left.map((r) => r.status)).toEqual(["booked", "booked"]);
  });
});
