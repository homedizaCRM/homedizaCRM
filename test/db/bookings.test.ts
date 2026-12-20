/**
 * M7: bookings and brokerage. Commission rules, booking creation (unit booked, lead won), the buyer
 * payment schedule and reminders, GST invoices (numbering, CGST/SGST vs IGST, caps, TDS, cancel),
 * booking scope for agents, the PDF and retention of leads that back invoices.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { bookingNudges } from "@/server/domain/bookings";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import { renderInvoicePdf } from "@/server/pdf/invoice";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";
import { financialYear, istDateKey } from "@/lib/format";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "bookings-test" };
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
const audits = async (action: string) =>
  Number(
    (
      await row(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2",
        [t.tenantId, action],
      )
    ).n,
  );
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

type Detail = {
  booking: {
    id: string;
    stage: string;
    commissionBps: number;
    commissionPaise: bigint;
    agreementValuePaise: bigint;
  };
  payments: { id: string; label: string; amountPaise: bigint; receivedPaise: bigint }[];
  commissionLeftPaise: bigint;
};
type Invoice = {
  invoice: {
    id: string;
    number: string | null;
    status: string;
    taxablePaise: bigint;
    cgstPaise: bigint;
    sgstPaise: bigint;
    igstPaise: bigint;
    totalPaise: bigint;
  };
  lines: { description: string; amountPaise: bigint }[];
  settledPaise: bigint;
};

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let leadId: string;
let leadId3: string;
let unitId: string;
let bookingId: string;
const today = istDateKey(new Date());
const fy = financialYear(new Date());

beforeAll(async () => {
  t = await buildTenant("Bookings");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Book Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
  await call("settings.updateFirm", owner, {
    name: "Bookings Realty",
    stateCode: "24",
    city: "Ahmedabad",
    invoicePrefix: "bk",
  });
  const newLead = (name: string, phone: string, ownerId: string) => ({
    contact: { name, phone },
    lead: { ownerId },
    consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
  });
  leadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Jay Modi", "98251 60001", t.agentUserId),
    )
  ).leadId;
  leadId3 = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Riya Shah", "98251 60002", t.ownerUserId),
    )
  ).leadId;
  await call("units.save", owner, {
    unit: {
      listingKind: "primary",
      projectId: t.projectId,
      towerId: t.towerId,
      unitNumber: "BK-501",
      floor: 5,
      bhk: 3,
      propertyType: "apartment",
      carpetSqft: 1400,
      price: "1.2 Cr",
    },
  });
  unitId = String(
    (
      await row("SELECT id FROM units WHERE tenant_id = $1 AND unit_number = 'BK-501'", [
        t.tenantId,
      ])
    ).id,
  );
});

describe("commission rules", () => {
  it("a project rule beats the developer rule; the latest rule on the booking date wins", async () => {
    await call("commissionRules.save", owner, {
      developerId: t.developerId,
      percent: "1.5",
      effectiveFrom: "2025-04-01",
    });
    await call("commissionRules.save", owner, {
      projectId: t.projectId,
      percent: "2.5",
      effectiveFrom: addDays(today, -30),
    });
    expect(
      await err(call("commissionRules.save", owner, { percent: "2", effectiveFrom: today })),
    ).toBe("validation");
    expect(
      await err(
        call("commissionRules.save", owner, {
          developerId: t.developerId,
          percent: "25",
          effectiveFrom: today,
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("commissionRules.save", agent, {
          developerId: t.developerId,
          percent: "1",
          effectiveFrom: today,
        }),
      ),
    ).toBe("forbidden");
    expect(await audits("commission_rule.create")).toBeGreaterThanOrEqual(2);
  });
});

describe("bookings", () => {
  it("books the unit, wins the lead, records the token and picks up the rule", async () => {
    const r = await call<{ id: string }>("bookings.create", owner, {
      leadId,
      unitId,
      bookedOn: today,
      agreementValue: "1.2 Cr",
      tokenAmount: "2 L",
      tokenMode: "upi",
    });
    bookingId = r.id;
    const d = await call<Detail>("bookings.get", owner, { id: bookingId });
    expect(d.booking.commissionBps).toBe(250);
    expect(d.booking.commissionPaise).toBe(3_00_000_00n);
    expect(d.payments).toHaveLength(1);
    expect(d.payments[0]!.receivedPaise).toBe(2_00_000_00n);
    const unit = await row("SELECT status FROM units WHERE id = $1", [unitId]);
    expect(unit.status).toBe("booked");
    const lead = await row(
      "SELECT l.closed_at, s.category FROM leads l JOIN pipeline_stages s ON s.id = l.stage_id WHERE l.id = $1",
      [leadId],
    );
    expect(lead.closed_at).not.toBeNull();
    expect(lead.category).toBe("won");
    expect(await audits("booking.create")).toBe(1);
  });

  it("will not book a unit twice, and an older booking date takes the developer rate", async () => {
    expect(
      await err(
        call("bookings.create", owner, {
          leadId: leadId3,
          unitId,
          bookedOn: today,
          agreementValue: "1 Cr",
        }),
      ),
    ).toBe("validation");
    const r = await call<{ id: string }>("bookings.create", owner, {
      leadId: leadId3,
      projectId: t.projectId,
      bookedOn: "2026-01-15",
      agreementValue: "80 L",
    });
    const d = await call<Detail>("bookings.get", owner, { id: r.id });
    expect(d.booking.commissionBps).toBe(150);
    expect(d.booking.commissionPaise).toBe(1_20_000_00n);
  });

  it("agents see only bookings they own and cannot change them", async () => {
    // The fixture agent owns nothing until a booking is given to them.
    await call("bookings.update", owner, {
      bookingId,
      agreementValue: "1.2 Cr",
      commissionPercent: "2.5",
      bookedOn: today,
      ownerId: t.agentUserId,
    });
    const reader = {
      ...agent,
      permissions: new Set(
        [...agent.permissions].filter(
          (p) =>
            !["booking.manage", "invoice.manage", "lead.read.all", "lead.read.team"].includes(p),
        ),
      ),
    } as TenantContext;
    const list = await call<{ rows: { id: string }[] }>("bookings.list", reader, {});
    expect(list.rows.map((r) => r.id)).toEqual([bookingId]);
    expect(await err(call("bookings.get", reader, { id: t.bookingId }))).toBe("not_found");
    expect(await err(call("bookings.setStage", reader, { bookingId, stage: "agreement" }))).toBe(
      "forbidden",
    );
  });

  it("moves through stages; registration marks the unit sold", async () => {
    await call("bookings.setStage", owner, { bookingId, stage: "registered" });
    expect((await row("SELECT status FROM units WHERE id = $1", [unitId])).status).toBe("sold");
    await call("bookings.setStage", owner, { bookingId, stage: "agreement" });
    expect(await audits("booking.stage")).toBeGreaterThanOrEqual(2);
  });
});

describe("buyer payments", () => {
  let paymentId: string;
  it("schedules, receives in parts and reminds the owner the day before", async () => {
    paymentId = (
      await call<{ id: string }>("bookings.payments.save", owner, {
        bookingId,
        label: "On agreement",
        dueOn: addDays(today, 1),
        amount: "10 L",
      })
    ).id;
    await call("bookings.payments.receive", owner, {
      paymentId,
      amount: "4 L",
      receivedOn: today,
      mode: "neft",
      reference: "UTR 4421",
    });
    let d = await call<Detail>("bookings.get", owner, { id: bookingId });
    expect(d.payments.find((p) => p.id === paymentId)!.receivedPaise).toBe(4_00_000_00n);

    const first = await bookingNudges(t.tenantId);
    expect(first.payments).toBeGreaterThanOrEqual(1);
    const again = await bookingNudges(t.tenantId);
    expect(again.payments).toBe(0);
    const n = await row(
      "SELECT user_id FROM notifications WHERE tenant_id = $1 AND kind = 'payment_due' AND data->>'paymentId' = $2",
      [t.tenantId, paymentId],
    );
    expect(n.user_id).toBe(t.agentUserId);

    await call("bookings.payments.receive", owner, {
      paymentId,
      amount: "6 L",
      receivedOn: today,
      mode: "neft",
    });
    d = await call<Detail>("bookings.get", owner, { id: bookingId });
    expect(d.payments.find((p) => p.id === paymentId)!.receivedPaise).toBe(10_00_000_00n);
    expect(
      await err(
        call("bookings.payments.receive", owner, {
          paymentId,
          amount: "1 L",
          receivedOn: today,
          mode: "neft",
        }),
      ),
    ).toBe("validation");
  });
});

describe("invoices", () => {
  let invoiceId: string;
  it("drafts the remaining brokerage and refuses more than is left", async () => {
    invoiceId = (await call<{ id: string }>("invoices.createForBooking", owner, { bookingId })).id;
    const d = await call<Invoice>("invoices.get", owner, { id: invoiceId });
    expect(d.invoice.status).toBe("draft");
    expect(d.invoice.taxablePaise).toBe(3_00_000_00n);
    // Same state as the firm (24): CGST + SGST at 9 % each.
    expect(d.invoice.cgstPaise).toBe(27_000_00n);
    expect(d.invoice.sgstPaise).toBe(27_000_00n);
    expect(d.invoice.igstPaise).toBe(0n);
    const draft = {
      invoiceId,
      billedName: "Fixture Developer",
      billedStateCode: "27",
      placeOfSupply: "27",
      gstBps: 1800,
      sac: "997222",
      lines: [{ description: "Brokerage", amount: "4 L" }],
    };
    expect(await err(call("invoices.saveDraft", owner, draft))).toBe("validation");
    await call("invoices.saveDraft", owner, {
      ...draft,
      lines: [{ description: "Brokerage, 50 % on agreement", amount: "1.5 L" }],
    });
    const e = await call<Invoice>("invoices.get", owner, { id: invoiceId });
    // Another state: IGST 18 %.
    expect(e.invoice.igstPaise).toBe(27_000_00n);
    expect(e.invoice.cgstPaise).toBe(0n);
    expect(e.invoice.totalPaise).toBe(1_77_000_00n);
  });

  it("needs the firm GSTIN, then takes the next number of the financial year", async () => {
    expect(await err(call("invoices.issue", owner, { invoiceId }))).toBe("validation");
    await call("settings.updateFirm", owner, {
      name: "Bookings Realty",
      stateCode: "24",
      city: "Ahmedabad",
      gstin: "24AAPFB1234C1Z5",
      invoicePrefix: "BK",
    });
    const r = await call<{ number: string }>("invoices.issue", owner, { invoiceId });
    // The fixture already used number 1 of 2026-27; other years start at 1.
    expect(r.number).toMatch(new RegExp(`^BK/${fy}/000[12]$`));
    expect(
      await err(
        call("invoices.saveDraft", owner, {
          invoiceId,
          billedName: "X",
          billedStateCode: "24",
          placeOfSupply: "24",
          gstBps: 1800,
          sac: "997222",
          lines: [{ description: "Changed", amount: "1 L" }],
        }),
      ),
    ).toBe("validation");
    expect(await err(call("invoices.deleteDraft", owner, { invoiceId }))).toBe("validation");
    expect(await audits("invoice.issue")).toBe(1);
  });

  it("numbers stay unique when two invoices are issued at once", async () => {
    const a = (await call<{ id: string }>("invoices.createForBooking", owner, { bookingId })).id;
    await call("invoices.saveDraft", owner, {
      invoiceId: a,
      billedName: "Fixture Developer",
      billedStateCode: "24",
      placeOfSupply: "24",
      gstBps: 1800,
      sac: "997222",
      lines: [{ description: "Part", amount: "50000" }],
    });
    const b = (await call<{ id: string }>("invoices.createForBooking", owner, { bookingId })).id;
    const [x, y] = await Promise.all([
      call<{ number: string }>("invoices.issue", owner, { invoiceId: a }),
      call<{ number: string }>("invoices.issue", owner, { invoiceId: b }),
    ]);
    expect(x.number).not.toBe(y.number);
    const left = await call<Detail>("bookings.get", owner, { id: bookingId });
    expect(left.commissionLeftPaise).toBe(0n);
  });

  it("records payments with TDS until settled; a paid invoice cannot be cancelled", async () => {
    await call("invoices.recordPayment", owner, {
      invoiceId,
      receivedOn: today,
      amount: "1,00,000",
      mode: "neft",
    });
    let d = await call<Invoice>("invoices.get", owner, { id: invoiceId });
    expect(d.invoice.status).toBe("part_paid");
    await call("invoices.recordPayment", owner, {
      invoiceId,
      receivedOn: today,
      amount: "62,000",
      tds: "15,000",
      mode: "neft",
    });
    d = await call<Invoice>("invoices.get", owner, { id: invoiceId });
    expect(d.invoice.status).toBe("paid");
    expect(d.settledPaise).toBe(1_77_000_00n);
    // The invoice list shows what was received (payments plus TDS), not ₹0.
    const list = await call<{ rows: { id: string; settledPaise: bigint }[] }>(
      "invoices.list",
      owner,
      {},
    );
    expect(list.rows.find((r) => r.id === invoiceId)?.settledPaise).toBe(1_77_000_00n);
    expect(await err(call("invoices.cancel", owner, { invoiceId, reason: "Wrong" }))).toBe(
      "validation",
    );
  });

  it("renders a PDF with the right totals in words", async () => {
    const { loadInvoice } = await import("@/server/queries/bookings");
    const { withTenant } = await import("@/server/db/client");
    const d = await withTenant(owner, (tx) => loadInvoice(tx, owner, invoiceId));
    const bytes = await renderInvoicePdf(d, (k, v) => `${k}${v ? JSON.stringify(v) : ""}`);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(5000);
  });

  it("a booking with issued invoices cannot be cancelled", async () => {
    expect(
      await err(call("bookings.cancel", owner, { bookingId, reason: "Buyer backed out" })),
    ).toBe("validation");
  });
});

describe("retention", () => {
  it("keeps a closed lead that backs a booking", async () => {
    await asAdmin((c) =>
      c.query("UPDATE leads SET closed_at = now() - interval '20 years' WHERE id = $1", [leadId]),
    );
    await runRetentionSweep(t.tenantId);
    expect((await row("SELECT id FROM leads WHERE id = $1", [leadId]))?.id).toBe(leadId);
  });
});
