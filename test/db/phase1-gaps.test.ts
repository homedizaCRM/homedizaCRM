/**
 * Phase 1 gap fixes: tentative bookings (unit held, confirm books it and wins the lead), key dates
 * and home loan, payment receipts, daily nudges for tentative bookings and visits left without an
 * outcome, the "visit done, no feedback" smart list filter, and custom fields of type "file".
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/bookings/receipts/[id]/route";
import "@/app/api/custom-files/[id]/route";
import "@/app/api/files/[id]/route";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { staleNudges } from "@/server/domain/nudges";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";
import { istDateKey } from "@/lib/format";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "phase1-test" };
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
const exec = (sql: string, args: unknown[]) => asAdmin((c) => c.query(sql, args));
const audits = async (action: string) =>
  Number(
    (
      await row(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2",
        [t.tenantId, action],
      )
    ).n,
  );
const pdf = (name: string) =>
  new File([new TextEncoder().encode("%PDF-1.4 receipt")], name, { type: "application/pdf" });

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let leadId: string;
let unitId: string;
let bookingId: string;
const today = istDateKey(new Date());

type Detail = {
  booking: {
    stage: string;
    agreementOn: string | null;
    loanBank: string | null;
    loanAmountPaise: bigint | null;
    loanStatus: string | null;
  };
  payments: { id: string; receipts: { id: string; name: string }[] }[];
};

beforeAll(async () => {
  t = await buildTenant("Phase1");
  owner = t.ownerCtx;
  // A plain agent: own and team scope only (the fixture grants lead.read.all).
  await exec("DELETE FROM user_grants WHERE tenant_id = $1 AND user_id = $2", [
    t.tenantId,
    t.agentUserId,
  ]);
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "P1 Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
  leadId = (
    await call<{ leadId: string }>("leads.create", owner, {
      contact: { name: "Mehul Joshi", phone: "98251 70001" },
      lead: { ownerId: t.ownerUserId },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    })
  ).leadId;
  await call("units.save", owner, {
    unit: {
      listingKind: "primary",
      projectId: t.projectId,
      towerId: t.towerId,
      unitNumber: "P1-701",
      floor: 7,
      bhk: 2,
      propertyType: "apartment",
      carpetSqft: 1100,
      price: "85 L",
    },
  });
  unitId = String(
    (
      await row("SELECT id FROM units WHERE tenant_id = $1 AND unit_number = 'P1-701'", [
        t.tenantId,
      ])
    ).id,
  );
});

describe("tentative bookings", () => {
  it("holds the unit without winning the lead; confirming books it and wins the lead", async () => {
    const kpi = async () =>
      (await call<{ kpi: { bookings: number } }>("bookings.list", owner, {})).kpi.bookings;
    const before = await kpi();
    bookingId = (
      await call<{ id: string }>("bookings.create", owner, {
        leadId,
        unitId,
        bookedOn: today,
        agreementValue: "85 L",
        tokenAmount: "51,000",
        tokenMode: "cheque",
        tentative: true,
      })
    ).id;
    const u = await row("SELECT status, hold_by, hold_until FROM units WHERE id = $1", [unitId]);
    expect(u.status).toBe("hold");
    expect(u.hold_by).toBe(t.ownerUserId);
    expect(u.hold_until).toBeNull();
    const l = await row("SELECT closed_at FROM leads WHERE id = $1", [leadId]);
    expect(l.closed_at).toBeNull();
    // Tentative bookings don't count in the booking KPIs.
    expect(await kpi()).toBe(before);
    expect(await err(call("invoices.createForBooking", owner, { bookingId }))).toBe("validation");

    await call("bookings.setStage", owner, { bookingId, stage: "booked" });
    expect((await row("SELECT status FROM units WHERE id = $1", [unitId])).status).toBe("booked");
    expect((await row("SELECT closed_at FROM leads WHERE id = $1", [leadId])).closed_at).not.toBe(
      null,
    );
    expect(await kpi()).toBe(before + 1);

    await call("bookings.setStage", owner, { bookingId, stage: "agreement" });
    const d = await call<Detail>("bookings.get", owner, { id: bookingId });
    expect(d.booking.stage).toBe("agreement");
    expect(d.booking.agreementOn).toBe(today);
    expect(await audits("booking.stage")).toBeGreaterThanOrEqual(2);
  });

  it("cancelling a tentative booking frees the held unit", async () => {
    await call("units.save", owner, {
      unit: {
        listingKind: "primary",
        projectId: t.projectId,
        towerId: t.towerId,
        unitNumber: "P1-702",
        floor: 7,
        bhk: 2,
        propertyType: "apartment",
        carpetSqft: 1100,
        price: "86 L",
      },
    });
    const u2 = String(
      (
        await row("SELECT id FROM units WHERE tenant_id = $1 AND unit_number = 'P1-702'", [
          t.tenantId,
        ])
      ).id,
    );
    const { id } = await call<{ id: string }>("bookings.create", owner, {
      leadId: t.leadId,
      unitId: u2,
      bookedOn: today,
      agreementValue: "86 L",
      tentative: true,
    });
    expect((await row("SELECT status FROM units WHERE id = $1", [u2])).status).toBe("hold");
    await call("bookings.cancel", owner, { bookingId: id, reason: "Buyer backed out" });
    expect((await row("SELECT status FROM units WHERE id = $1", [u2])).status).toBe("available");
  });

  it("saves key dates and the home loan, and rejects Aadhaar numbers in the bank name", async () => {
    await call("bookings.update", owner, {
      bookingId,
      agreementValue: "85 L",
      commissionPercent: "2",
      bookedOn: today,
      possessionOn: "2028-03-31",
      loanBank: "Bank of Baroda",
      loanAmount: "60 L",
      loanStatus: "sanctioned",
    });
    const d = await call<Detail>("bookings.get", owner, { id: bookingId });
    expect(d.booking.loanBank).toBe("Bank of Baroda");
    expect(d.booking.loanAmountPaise).toBe(60_00_000_00n);
    expect(d.booking.loanStatus).toBe("sanctioned");
    expect(
      await err(
        call("bookings.update", owner, {
          bookingId,
          agreementValue: "85 L",
          commissionPercent: "2",
          bookedOn: today,
          loanBank: "Aadhaar 2345 6789 0123",
        }),
      ),
    ).toBe("validation");
  });
});

describe("payment receipts", () => {
  it("uploads, opens (audited) and removes a receipt; out-of-scope users get not found", async () => {
    const d = await call<Detail>("bookings.get", owner, { id: bookingId });
    const paymentId = d.payments[0]!.id;
    const { id } = await call<{ id: string }>("bookings.receipts.upload", owner, {
      paymentId,
      file: pdf("Cheque Mehul.pdf"),
    });
    const a = await row("SELECT * FROM attachments WHERE id = $1", [id]);
    expect(a.entity_type).toBe("booking_payment");
    expect(String(a.storage_key)).toMatch(new RegExp(`^tenant/${t.tenantId}/docs/`));
    expect(JSON.stringify(a)).not.toContain("Mehul");
    const after = await call<Detail>("bookings.get", owner, { id: bookingId });
    expect(after.payments[0]!.receipts).toEqual([
      expect.objectContaining({ id, name: "Cheque Mehul.pdf" }),
    ]);
    const body = await registry.get("bookings.receipts.open")!.invoke(owner, { id });
    expect(String(body)).toContain("%PDF");
    expect(await audits("booking.receipt.view")).toBe(1);
    // The agent does not own this booking and has no booking.manage: not found / forbidden.
    expect(await err(registry.get("bookings.receipts.open")!.invoke(agent, { id }))).toBe(
      "not_found",
    );
    expect(
      await err(call("bookings.receipts.upload", agent, { paymentId, file: pdf("x.pdf") })),
    ).toBe("forbidden");
    // Lead documents can't be opened through the receipt route, and the other way round.
    expect(
      await err(registry.get("bookings.receipts.open")!.invoke(owner, { id: t.attachmentId })),
    ).toBe("not_found");
    expect(await err(registry.get("files.open")!.invoke(owner, { id }))).toBe("not_found");
    await call("bookings.receipts.remove", owner, { attachmentId: id });
    expect(
      (await call<Detail>("bookings.get", owner, { id: bookingId })).payments[0]!.receipts,
    ).toEqual([]);
    expect(await audits("booking.receipt.upload")).toBe(1);
    expect(await audits("booking.receipt.remove")).toBe(1);
  });
});

describe("daily nudges", () => {
  it("nudges a tentative booking and an open visit after 3 days, once a day", async () => {
    const { id } = await call<{ id: string }>("bookings.create", owner, {
      leadId: t.leadId2,
      bookedOn: today,
      agreementValue: "70 L",
      projectId: t.projectId,
      tentative: true,
    });
    await exec("UPDATE bookings SET created_at = now() - interval '4 days' WHERE id = $1", [id]);
    const visit = await call<{ id: string }>("visits.create", owner, {
      leadId,
      scheduledAt: "2030-01-01T10:00",
      agentId: t.agentUserId,
    });
    await exec("UPDATE site_visits SET scheduled_at = now() - interval '4 days' WHERE id = $1", [
      visit.id,
    ]);
    const first = await staleNudges(t.tenantId);
    expect(first.bookings).toBeGreaterThanOrEqual(1);
    expect(first.visits).toBeGreaterThanOrEqual(1);
    const n = await row(
      "SELECT user_id FROM notifications WHERE tenant_id = $1 AND kind = 'visit_feedback' AND data->>'visitId' = $2",
      [t.tenantId, visit.id],
    );
    expect(n.user_id).toBe(t.agentUserId);
    const again = await staleNudges(t.tenantId);
    expect(again).toEqual({ bookings: 0, visits: 0 });
  });
});

describe("smart list: visit done, no feedback", () => {
  it("lists leads whose done visit has no feedback written", async () => {
    const v = await call<{ id: string }>("visits.create", owner, {
      leadId,
      scheduledAt: "2030-01-02T10:00",
    });
    await exec("UPDATE site_visits SET scheduled_at = now() - interval '2 hours' WHERE id = $1", [
      v.id,
    ]);
    await call("visits.setStatus", owner, {
      visitId: v.id,
      outcome: { status: "done", interest: "warm" },
    });
    const list = await call<{ items: { id: string }[] }>("leads.list", owner, {
      view: "all",
      followup: "no_feedback",
    });
    expect(list.items.map((i) => i.id)).toContain(leadId);
    await exec("UPDATE site_visits SET feedback = 'Liked the view' WHERE lead_id = $1", [leadId]);
    const after = await call<{ items: { id: string }[] }>("leads.list", owner, {
      view: "all",
      followup: "no_feedback",
    });
    expect(after.items.map((i) => i.id)).not.toContain(leadId);
  });
});

describe("custom fields of type file", () => {
  it("uploads into the field, replaces, opens with a scope check, and can't be set by the form", async () => {
    await call("customFields.save", owner, {
      entity: "booking",
      label: "Allotment letter",
      type: "file",
    });
    const up = await call<{ id: string }>("customFields.uploadFile", owner, {
      entity: "booking",
      id: bookingId,
      key: "allotment_letter",
      file: pdf("Allotment.pdf"),
    });
    const rec = await call<{
      values: Record<string, unknown>;
      files: Record<string, { name: string }>;
    }>("customFields.forRecord", owner, { entity: "booking", id: bookingId });
    expect(rec.values.allotment_letter).toBe(up.id);
    expect(rec.files.allotment_letter!.name).toBe("Allotment.pdf");
    const body = await registry.get("customFields.openFile")!.invoke(owner, { id: up.id });
    expect(String(body)).toContain("%PDF");
    expect(await audits("custom_file.view")).toBe(1);
    // The agent can't see this booking.
    expect(await err(registry.get("customFields.openFile")!.invoke(agent, { id: up.id }))).toBe(
      "not_found",
    );
    // The values form can't point the field at another file.
    await call("customFields.saveValues", owner, {
      entity: "booking",
      id: bookingId,
      values: { allotment_letter: t.attachmentId },
    });
    expect(
      (
        await call<{ values: Record<string, unknown> }>("customFields.forRecord", owner, {
          entity: "booking",
          id: bookingId,
        })
      ).values.allotment_letter,
    ).toBe(up.id);
    // Replacing deletes the old file; the old id no longer opens.
    const second = await call<{ id: string }>("customFields.uploadFile", owner, {
      entity: "booking",
      id: bookingId,
      key: "allotment_letter",
      file: pdf("Allotment v2.pdf"),
    });
    expect(await err(registry.get("customFields.openFile")!.invoke(owner, { id: up.id }))).toBe(
      "not_found",
    );
    // Not a file field, or not a field at all: refused.
    expect(
      await err(
        call("customFields.uploadFile", owner, {
          entity: "lead",
          id: leadId,
          key: "probe",
          file: pdf("x.pdf"),
        }),
      ),
    ).toBe("validation");
    await call("customFields.removeFile", owner, {
      entity: "booking",
      id: bookingId,
      key: "allotment_letter",
    });
    expect(await err(registry.get("customFields.openFile")!.invoke(owner, { id: second.id }))).toBe(
      "not_found",
    );
    expect(await audits("custom_values.update")).toBeGreaterThanOrEqual(3);
  });
});
