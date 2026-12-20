import "server-only";
import { and, asc, desc, eq, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { contacts, leases, leads, tenantSettings, tenants, units, users } from "@/server/db/schema";
import { leadVisible } from "@/server/domain/leads";
import { defineQuery } from "@/server/ops/define";
import { NotFoundError } from "@/server/ops/errors";
import { can, canSaveListing, ownerContactScope, type PolicySubject } from "@/server/policy";
import { financialYear, istDateKey } from "@/lib/format";
import { LEASE_RENEWAL_DAYS } from "@/lib/inventory-options";

const ownerContact = alias(contacts, "lease_owner");
const tenantContact = alias(contacts, "lease_tenant");

/**
 * Lease rows for screens. The landlord must be visible (owner.read). The tenant's name shows only
 * when their lead is in the user's lead scope; otherwise the row reads "a tenant".
 */
function leaseRows(tx: Tx, ctx: PolicySubject, where: SQL | undefined) {
  return tx
    .select({
      id: leases.id,
      status: leases.status,
      startOn: leases.startOn,
      endOn: leases.endOn,
      months: leases.months,
      lockInMonths: leases.lockInMonths,
      noticeMonths: leases.noticeMonths,
      rentPaise: leases.rentPaise,
      depositPaise: leases.depositPaise,
      escalationBps: leases.escalationBps,
      rentReminders: leases.rentReminders,
      rentDueDay: leases.rentDueDay,
      brokerageOwnerPaise: leases.brokerageOwnerPaise,
      brokerageTenantPaise: leases.brokerageTenantPaise,
      renewedFromId: leases.renewedFromId,
      endedOn: leases.endedOn,
      endReason: leases.endReason,
      unitId: leases.unitId,
      unitNumber: units.unitNumber,
      society: units.society,
      locality: units.locality,
      bhk: units.bhk,
      ownerId: leases.ownerId,
      ownerName: ownerContact.name,
      leadId: sql<string | null>`case when ${leadVisible(ctx)} then ${leads.id} end`,
      tenantName: sql<string | null>`case when ${leadVisible(ctx)} then ${tenantContact.name} end`,
      agentName: users.name,
      /** Brokerage already on a (not cancelled) invoice, per side. */
      billedOwnerPaise: sql<string>`(select coalesce(sum(i.taxable_paise), 0)::text from invoices i where i.lease_id = ${leases.id} and i.lease_side = 'owner' and i.status <> 'cancelled')`,
      billedTenantPaise: sql<string>`(select coalesce(sum(i.taxable_paise), 0)::text from invoices i where i.lease_id = ${leases.id} and i.lease_side = 'tenant' and i.status <> 'cancelled')`,
    })
    .from(leases)
    .innerJoin(units, eq(units.id, leases.unitId))
    .innerJoin(ownerContact, eq(ownerContact.id, leases.ownerId))
    .innerJoin(leads, eq(leads.id, leases.leadId))
    .innerJoin(tenantContact, eq(tenantContact.id, leads.contactId))
    .leftJoin(users, eq(users.id, leases.agentId))
    .where(and(ownerContactScope(ctx, leases.ownerId), where));
}
export type LeaseRow = Awaited<ReturnType<typeof leaseRows>>[number];

/** Leases of one owner's homes, newest first (the owner page shows each home's current lease). */
export function leasesForOwner(tx: Tx, ctx: PolicySubject, ownerId: string) {
  return leaseRows(tx, ctx, eq(leases.ownerId, ownerId)).orderBy(desc(leases.startOn));
}

/** Leads the user can sign a lease for: open enquiries in their scope, people looking to rent first. */
export function tenantLeadOptions(tx: Tx, ctx: PolicySubject) {
  return tx
    .select({ id: leads.id, name: contacts.name, purpose: leads.purpose })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(and(leadVisible(ctx), isNull(leads.closedAt)))
    .orderBy(sql`${leads.purpose} = 'rent' desc`, desc(leads.lastActivityAt))
    .limit(200);
}

export const LEASE_VIEWS = ["active", "ending", "past"] as const;

export const leaseList = defineQuery({
  name: "leases.list",
  auth: "tenant",
  permission: "owner.read",
  input: z.object({ view: z.enum(LEASE_VIEWS).default("active") }),
  probe: () => ({ view: "active" }),
  handler: async ({ tx, ctx, input }) => {
    const today = istDateKey(new Date());
    const soon = istDateKey(new Date(Date.now() + LEASE_RENEWAL_DAYS * 86_400_000));
    const where =
      input.view === "active"
        ? eq(leases.status, "active")
        : input.view === "ending"
          ? and(eq(leases.status, "active"), lte(leases.endOn, soon))
          : ne(leases.status, "active");
    const rows = await leaseRows(tx, ctx, where)
      .orderBy(input.view === "past" ? desc(leases.updatedAt) : asc(leases.endOn))
      .limit(300);

    // Summary across all visible leases: what's let now, what ends soon, brokerage this FY.
    const fy = financialYear(new Date());
    const fyStart = `${fy.slice(0, 4)}-04-01`;
    const [sum] = await tx
      .select({
        active: sql<number>`count(*) filter (where ${leases.status} = 'active')::int`,
        ending: sql<number>`count(*) filter (where ${leases.status} = 'active' and ${leases.endOn} <= ${soon})::int`,
        rentPaise: sql<string>`coalesce(sum(${leases.rentPaise}) filter (where ${leases.status} = 'active'), 0)::text`,
        brokeragePaise: sql<string>`coalesce(sum(${leases.brokerageOwnerPaise} + ${leases.brokerageTenantPaise}) filter (where ${leases.startOn} >= ${fyStart}), 0)::text`,
      })
      .from(leases)
      .where(ownerContactScope(ctx, leases.ownerId));
    const overdue = rows.filter((r) => r.status === "active" && r.endOn < today).map((r) => r.id);
    return {
      view: input.view,
      today,
      fy,
      leases: rows,
      overdue,
      summary: {
        active: sum?.active ?? 0,
        ending: sum?.ending ?? 0,
        rentPaise: BigInt(sum?.rentPaise ?? "0"),
        brokeragePaise: BigInt(sum?.brokeragePaise ?? "0"),
      },
      can: {
        manage: can(ctx, "owner.manage") && canSaveListing(ctx, "rental"),
        invoice: can(ctx, "invoice.manage"),
      },
    };
  },
});
export type LeaseList = Awaited<ReturnType<typeof leaseList.run>>;

/** The current (or latest) lease of each listed home. */
export function latestByUnit(rows: LeaseRow[]) {
  const out = new Map<string, LeaseRow>();
  for (const r of rows) {
    const seen = out.get(r.unitId);
    if (!seen || (seen.status !== "active" && (r.status === "active" || r.startOn > seen.startOn)))
      out.set(r.unitId, r);
  }
  return out;
}

/** One lease for the summary PDF: the owner must be visible; not found otherwise. */
export async function leaseForPdf(tx: Tx, ctx: PolicySubject, leaseId: string) {
  const [l] = await leaseRows(tx, ctx, eq(leases.id, leaseId)).limit(1);
  if (!l) throw new NotFoundError();
  const [firm] = await tx
    .select({
      name: tenants.name,
      legalName: tenantSettings.legalName,
      address: tenantSettings.address,
      city: tenantSettings.city,
    })
    .from(tenants)
    .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
    .limit(1);
  return {
    lease: {
      ...l,
      home: [[l.society, l.unitNumber].filter(Boolean).join(" · "), l.locality]
        .filter(Boolean)
        .join(", "),
    },
    firm: firm ?? { name: "", legalName: null, address: null, city: null },
  };
}
