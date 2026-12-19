/**
 * Billing (M10, ADR 0017). A firm's subscription and the invoices Homediza issues it are tenant
 * tables like any other: tenant_id, FORCE RLS, tenant_isolation, reached only through withTenant().
 * Three small global tables hold no firm data: Homediza's invoice counter, webhook event ids already
 * handled, and the user ids of platform admins.
 */
import {
  bigint,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { SUBSCRIPTION_STATUSES } from "@/lib/billing";
import { users } from "./auth";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const subscriptionStatus = pgEnum("subscription_status", SUBSCRIPTION_STATUSES);
export const billingProvider = pgEnum("billing_provider", ["stub", "razorpay"]);
export const billingInvoiceStatus = pgEnum("billing_invoice_status", ["paid", "due", "void"]);

/** One row per firm: its plan with Homediza. */
export const subscriptions = pgTable(
  "subscriptions",
  {
    /** One per firm; FK to tenants is in the security migration. */
    tenantId: tenantId().primaryKey(),
    status: subscriptionStatus().notNull().default("trialing"),
    trialEndsAt: timestamp({ withTimezone: true }).notNull(),
    /** Paid through this moment. Null until the first payment. */
    currentPeriodEnd: timestamp({ withTimezone: true }),
    pricePerSeatPaise: bigint({ mode: "bigint" }).notNull(),
    /** Billable seats at the last sync (nightly and at each invoice). */
    seats: integer().notNull().default(1),
    provider: billingProvider().notNull().default("stub"),
    providerSubscriptionId: text(),
    /** The provider's hosted payment page while a first payment is pending. */
    checkoutUrl: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [tenantIsolation()],
);

/**
 * Invoices Homediza issues to a firm. Kept for 8 years for GST, so no retention purge. Buyer and
 * supplier details are snapshots taken at issue time. Numbers come from the global counter below.
 */
export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: pk(),
    tenantId: tenantId(),
    number: text().notNull().unique(),
    fy: text().notNull(),
    status: billingInvoiceStatus().notNull(),
    invoiceDate: date({ mode: "string" }).notNull(),
    periodStart: date({ mode: "string" }).notNull(),
    periodEnd: date({ mode: "string" }).notNull(),
    seats: integer().notNull(),
    pricePerSeatPaise: bigint({ mode: "bigint" }).notNull(),
    gstBps: smallint().notNull(),
    taxablePaise: bigint({ mode: "bigint" }).notNull(),
    cgstPaise: bigint({ mode: "bigint" }).notNull(),
    sgstPaise: bigint({ mode: "bigint" }).notNull(),
    igstPaise: bigint({ mode: "bigint" }).notNull(),
    totalPaise: bigint({ mode: "bigint" }).notNull(),
    billedName: text().notNull(),
    billedGstin: text(),
    billedStateCode: text().notNull(),
    billedAddress: text(),
    supplierGstin: text(),
    supplierStateCode: text().notNull(),
    placeOfSupply: text().notNull(),
    provider: billingProvider().notNull(),
    providerPaymentId: text().unique(),
    paidAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.tenantId, t.invoiceDate), tenantIsolation()],
);

/** Homediza's invoice series, one counter per financial year: HDZ/2026-27/0001. */
export const billingInvoiceCounters = pgTable("billing_invoice_counters", {
  fy: text().primaryKey(),
  lastNo: integer().notNull().default(0),
});

/** Provider webhook events already handled, so a retried delivery does nothing twice. */
export const billingWebhookEvents = pgTable("billing_webhook_events", {
  id: text().primaryKey(),
  receivedAt: createdAt(),
});

/** People who run HomedizaCRM itself. Added by `pnpm platform:admin <email>`, never from the app. */
export const platformAdmins = pgTable("platform_admins", {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
});
