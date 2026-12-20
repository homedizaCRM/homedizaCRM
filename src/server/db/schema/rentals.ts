/**
 * M11 leases. A lease ties a rental listing (unit), its owner (a contact with owner_since) and the
 * tenant's lead. It snapshots rent, deposit, term, lock-in and notice, and the brokerage the firm
 * earns from each side. The unit is "rented" while a lease is active; the agent is nudged before it
 * ends. Renewing ends the old lease as "renewed" and starts a new one linked to it.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { LEASE_STATUSES } from "@/lib/inventory-options";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const leaseStatus = pgEnum("lease_status", LEASE_STATUSES);

export const leases = pgTable(
  "leases",
  {
    id: pk(),
    tenantId: tenantId(),
    unitId: uuid().notNull(),
    /** The landlord: a contact with owner_since. */
    ownerId: uuid().notNull(),
    /** The tenant's enquiry. Lead scope decides who sees the tenant's name. */
    leadId: uuid().notNull(),
    /** The agent who closed it; renewal nudges go to them. */
    agentId: uuid(),
    status: leaseStatus().notNull().default("active"),
    startOn: date().notNull(),
    /** Last day of the term (start + months − 1 day). */
    endOn: date().notNull(),
    months: integer().notNull(),
    lockInMonths: integer().notNull().default(0),
    noticeMonths: integer().notNull().default(1),
    rentPaise: bigint({ mode: "bigint" }).notNull(),
    depositPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    /** Yearly rent increase in basis points (5 % = 500); suggests the rent on renewal. */
    escalationBps: integer().notNull().default(0),
    brokerageOwnerPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    brokerageTenantPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    renewedFromId: uuid(),
    endedOn: date(),
    endReason: text(),
    notes: text(),
    /** M12: remind the agent each month on the rent day (1–28), when the firm follows up rent. */
    rentReminders: boolean().notNull().default(false),
    rentDueDay: integer().notNull().default(1),
    rentNudgedOn: date(),
    renewalNudgedAt: timestamp({ withTimezone: true }),
    endNudgedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("leases_end_idx").on(t.tenantId, t.status, t.endOn),
    index("leases_unit_idx").on(t.tenantId, t.unitId),
    index("leases_lead_idx").on(t.tenantId, t.leadId),
    index("leases_owner_idx").on(t.tenantId, t.ownerId),
    /** One active lease per home. */
    uniqueIndex("leases_one_active_uq")
      .on(t.tenantId, t.unitId)
      .where(sql`status = 'active'`),
    tenantIsolation(),
  ],
);
