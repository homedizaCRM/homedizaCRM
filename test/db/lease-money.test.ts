/**
 * M12 rental money: brokerage invoices to a lease's owner and tenant (capped, GST, numbered with the
 * firm's other invoices), Accounts sees leases, monthly rent-due nudges, and the lease summary PDF.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/leases/[id]/pdf/route";
import type { TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { leaseNudges } from "@/server/domain/leases";
import { renderLeasePdf } from "@/server/pdf/lease";
import { leaseForPdf } from "@/server/queries/leases";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import { resolvePermissions, type Role } from "@/server/policy";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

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
const rows = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);
const exec = (sql: string, args: unknown[]) => asAdmin((c) => c.query(sql, args));
const as = (base: TenantContext, role: Role, userId = base.userId): TenantContext => ({
  ...base,
  userId,
  role,
  permissions: resolvePermissions(role, [], []),
  teamIds: [],
});

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let accounts: TenantContext;
let leaseId: string;
let unitId: string;

beforeAll(async () => {
  t = await buildTenant("LeaseMoney");
  owner = t.ownerCtx;
  agent = as(owner, "sales_agent", t.agentUserId);
  accounts = as(owner, "accounts");
  const ownerId = (
    await call<{ ownerId: string }>("owners.create", agent, {
      name: "Jayesh Landlord",
      phone: "98250 63001",
      consent: { source: "call", confirmed: true },
    })
  ).ownerId;
  unitId = (
    await call<{ id: string }>("listings.save", agent, {
      ownerId,
      unit: {
        listingKind: "rental",
        unitNumber: "G-12",
        propertyType: "apartment",
        society: "Lakeview",
        locality: "Gota",
        rent: "20000",
      },
    })
  ).id;
  const leadId = (
    await call<{ leadId: string }>("leads.create", agent, {
      contact: { name: "Pooja Tenant", phone: "98250 63002" },
      lead: { purpose: "rent" },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    })
  ).leadId;
  leaseId = (
    await call<{ id: string }>("leases.create", agent, {
      unitId,
      leadId,
      startOn: "2027-01-10",
      months: 11,
      rent: "20000",
      deposit: "60000",
      brokerageOwner: "20000",
      rentReminders: true,
      rentDueDay: 5,
    })
  ).id;
});

describe("lease brokerage invoices", () => {
  let invoiceId: string;

  it("Accounts sees leases but can't sign them", async () => {
    const list = await call<{ leases: { id: string }[]; can: { invoice: boolean } }>(
      "leases.list",
      accounts,
      { view: "active" },
    );
    expect(list.leases.map((l) => l.id)).toContain(leaseId);
    expect(list.can.invoice).toBe(true);
    expect(
      await err(
        call("leases.reminders", accounts, { leaseId, rentReminders: false, rentDueDay: 5 }),
      ),
    ).toBe("forbidden");
  });

  it("raises a draft to the owner for the agreed brokerage, with CGST and SGST", async () => {
    invoiceId = (
      await call<{ id: string }>("invoices.createForLease", accounts, { leaseId, side: "owner" })
    ).id;
    const inv = await row(
      "SELECT status, lease_side, billed_name, taxable_paise, cgst_paise, sgst_paise, igst_paise, booking_id FROM invoices WHERE id = $1",
      [invoiceId],
    );
    expect(inv).toMatchObject({
      status: "draft",
      lease_side: "owner",
      billed_name: "Jayesh Landlord",
      taxable_paise: String(20_000_00n),
      cgst_paise: String(1_800_00n),
      sgst_paise: String(1_800_00n),
      igst_paise: "0",
      booking_id: null,
    });
    const line = await row("SELECT description FROM invoice_lines WHERE invoice_id = $1", [
      invoiceId,
    ]);
    expect(String(line.description)).toContain("Lakeview");
    expect(
      (
        await row(
          "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'invoice.create' AND entity_id = $2",
          [t.tenantId, invoiceId],
        )
      ).n,
    ).toBe(1);
  });

  it("never bills more than agreed, and nothing from a side with no brokerage", async () => {
    expect(await err(call("invoices.createForLease", accounts, { leaseId, side: "owner" }))).toBe(
      "validation",
    );
    expect(await err(call("invoices.createForLease", accounts, { leaseId, side: "tenant" }))).toBe(
      "validation",
    );
    expect(
      await err(
        call("invoices.saveDraft", accounts, {
          invoiceId,
          billedName: "Jayesh Landlord",
          billedStateCode: "24",
          placeOfSupply: "24",
          gstBps: 1800,
          sac: "997222",
          lines: [{ description: "Brokerage", amount: "25000" }],
        }),
      ),
    ).toBe("validation");
  });

  it("issues it with the firm's invoice numbering", async () => {
    await exec("UPDATE tenant_settings SET gstin = '24ABCDE1234F1Z5' WHERE tenant_id = $1", [
      t.tenantId,
    ]);
    await call("invoices.issue", accounts, { invoiceId });
    const inv = await row("SELECT status, number FROM invoices WHERE id = $1", [invoiceId]);
    expect(inv.status).toBe("issued");
    expect(inv.number).toBeTruthy();
  });

  it("sales agents without invoice rights can't raise one", async () => {
    expect(await err(call("invoices.createForLease", agent, { leaseId, side: "owner" }))).toBe(
      "forbidden",
    );
  });

  it("an invoiced lease outlives retention", async () => {
    await exec(
      "UPDATE leases SET status = 'ended', ended_on = '2015-01-31', end_on = '2015-01-31', start_on = '2014-03-01' WHERE id = $1",
      [leaseId],
    );
    await runRetentionSweep(t.tenantId);
    expect(await row("SELECT id FROM leases WHERE id = $1", [leaseId])).toBeDefined();
    await exec(
      "UPDATE leases SET status = 'active', ended_on = NULL, start_on = '2027-01-10', end_on = '2027-12-09' WHERE id = $1",
      [leaseId],
    );
  });
});

describe("rent-due reminders", () => {
  const nudged = async () =>
    (
      await rows(
        "SELECT created_at FROM notifications WHERE tenant_id = $1 AND kind = 'rent_due' AND data->>'leaseId' = $2",
        [t.tenantId, leaseId],
      )
    ).length;

  it("skips the month the lease starts, then nudges once a month from the rent day", async () => {
    await leaseNudges(t.tenantId, new Date("2027-01-20T06:00:00Z"));
    expect(await nudged()).toBe(0);
    await leaseNudges(t.tenantId, new Date("2027-02-03T06:00:00Z"));
    expect(await nudged()).toBe(0);
    await leaseNudges(t.tenantId, new Date("2027-02-05T06:00:00Z"));
    await leaseNudges(t.tenantId, new Date("2027-02-18T06:00:00Z"));
    expect(await nudged()).toBe(1);
    await leaseNudges(t.tenantId, new Date("2027-03-07T06:00:00Z"));
    expect(await nudged()).toBe(2);
  });

  it("can be switched off, audited", async () => {
    await call("leases.reminders", agent, { leaseId, rentReminders: false, rentDueDay: 5 });
    await leaseNudges(t.tenantId, new Date("2027-04-06T06:00:00Z"));
    expect(await nudged()).toBe(2);
    expect(
      (
        await row(
          "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'lease.update' AND entity_id = $2",
          [t.tenantId, leaseId],
        )
      ).n,
    ).toBe(1);
  });
});

describe("lease summary PDF", () => {
  it("renders the recorded terms; channel partners can't download it", async () => {
    const d = await withTenant({ tenantId: t.tenantId }, (tx) => leaseForPdf(tx, agent, leaseId));
    expect(d.lease.tenantName).toBe("Pooja Tenant");
    expect(d.lease.home).toContain("Lakeview");
    const hidden = await withTenant({ tenantId: t.tenantId }, (tx) =>
      leaseForPdf(tx, as(owner, "sales_agent", t.ownerUserId), leaseId),
    );
    expect(hidden.lease.tenantName).toBeNull();
    const bytes = await renderLeasePdf({ ...d, by: "Test", at: "20 Dec 2026, 10:00" }, (k) => k);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(await err(call("leases.pdf", as(owner, "channel_partner"), { id: leaseId }))).toBe(
      "forbidden",
    );
  });
});
