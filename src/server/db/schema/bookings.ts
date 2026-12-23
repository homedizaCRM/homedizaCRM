/**
 * M7 bookings and brokerage. A booking ties a lead (the buyer) to a unit at an agreement value and
 * snapshots the brokerage the firm earns. The buyer's payment schedule to the developer is tracked
 * for follow-up (the firm does not hold that money). The firm bills its brokerage to the developer
 * with GST invoices, numbered per financial year without gaps.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const BOOKING_STAGES = [
  "tentative",
  "booked",
  "agreement",
  "loan",
  "registered",
  "possession",
  "cancelled",
] as const;
export const bookingStage = pgEnum("booking_stage", BOOKING_STAGES);
export const LOAN_STATUSES = ["applied", "sanctioned", "disbursed"] as const;
export const loanStatus = pgEnum("loan_status", LOAN_STATUSES);
export const PAYMENT_MODES = ["cheque", "neft", "rtgs", "upi", "cash", "loan", "other"] as const;
export const paymentMode = pgEnum("payment_mode", PAYMENT_MODES);
export const INVOICE_STATUSES = ["draft", "issued", "part_paid", "paid", "cancelled"] as const;
export const invoiceStatus = pgEnum("invoice_status", INVOICE_STATUSES);

export const bookings = pgTable(
  "bookings",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid().notNull(),
    unitId: uuid(),
    projectId: uuid(),
    developerId: uuid(),
    /** The agent who closed it; booking scope follows this owner. */
    ownerId: uuid(),
    stage: bookingStage().notNull().default("booked"),
    bookedOn: date().notNull(),
    agreementValuePaise: bigint({ mode: "bigint" }).notNull(),
    /** Brokerage rate snapshot in basis points (2 % = 200) and the amount it gives. */
    commissionBps: integer().notNull().default(0),
    commissionPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    notes: text(),
    /** Key dates and the buyer's home loan (lender name and amount; no account numbers). */
    agreementOn: date(),
    possessionOn: date(),
    loanBank: text(),
    loanAmountPaise: bigint({ mode: "bigint" }),
    loanStatus: loanStatus(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    /** M21: automatic buyer reminders paused for this booking (e.g. the buyer asked). */
    remindersPausedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    /** M8: custom field values keyed by custom_field_defs.key. */
    custom: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("bookings_tenant_booked_idx").on(t.tenantId, t.bookedOn),
    index("bookings_lead_idx").on(t.tenantId, t.leadId),
    tenantIsolation(),
  ],
);

/** The buyer's payment schedule to the developer, and what has been received. */
export const bookingPayments = pgTable(
  "booking_payments",
  {
    id: pk(),
    tenantId: tenantId(),
    bookingId: uuid().notNull(),
    label: text().notNull(),
    dueOn: date(),
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    receivedPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    receivedOn: date(),
    mode: paymentMode(),
    /** Cheque number or UTR. Not an account number. */
    reference: text(),
    position: integer().notNull().default(0),
    /** M45: due when this construction stage is completed (FK added by hand in 0056). */
    stageId: uuid(),
    /** M45: the day the stage was completed and this installment was demanded. */
    demandedOn: date(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("booking_payments_booking_idx").on(t.tenantId, t.bookingId),
    index("booking_payments_due_idx").on(t.tenantId, t.dueOn),
    tenantIsolation(),
  ],
);

/** Brokerage rates: a project rule beats a developer rule; the latest effective date wins. */
export const commissionRules = pgTable(
  "commission_rules",
  {
    id: pk(),
    tenantId: tenantId(),
    developerId: uuid(),
    projectId: uuid(),
    percentBps: integer().notNull(),
    effectiveFrom: date().notNull(),
    note: text(),
    createdBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    index("commission_rules_lookup_idx").on(t.tenantId, t.projectId, t.developerId),
    tenantIsolation(),
  ],
);

/** One counter row per tenant and financial year; locked FOR UPDATE when an invoice is issued. */
export const invoiceCounters = pgTable(
  "invoice_counters",
  {
    tenantId: tenantId(),
    fy: text().notNull(),
    lastSeq: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.fy] }), tenantIsolation()],
);

export const invoices = pgTable(
  "invoices",
  {
    id: pk(),
    tenantId: tenantId(),
    /** Set when issued: e.g. HDZ/2026-27/0001. Drafts have none. */
    number: text(),
    fy: text(),
    seq: integer(),
    status: invoiceStatus().notNull().default("draft"),
    bookingId: uuid(),
    developerId: uuid(),
    /** M12: brokerage on a lease, billed to its owner or its tenant. */
    leaseId: uuid(),
    leaseSide: text().$type<"owner" | "tenant">(),
    /** M46: brokerage on a resale deal, billed to its seller or its buyer (FK added by hand). */
    resaleDealId: uuid(),
    resaleSide: text().$type<"seller" | "buyer">(),
    billedName: text().notNull(),
    billedGstin: text(),
    billedStateCode: text().notNull(),
    billedAddress: text(),
    supplierGstin: text(),
    supplierStateCode: text().notNull(),
    placeOfSupply: text().notNull(),
    sac: text().notNull().default("997222"),
    gstBps: integer().notNull().default(1800),
    invoiceDate: date(),
    dueDate: date(),
    taxablePaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    cgstPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    sgstPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    igstPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    totalPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    notes: text(),
    issuedAt: timestamp({ withTimezone: true }),
    issuedBy: uuid(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("invoices_number_uq").on(t.tenantId, t.number),
    index("invoices_tenant_status_idx").on(t.tenantId, t.status),
    index("invoices_booking_idx").on(t.tenantId, t.bookingId),
    index("invoices_lease_idx").on(t.tenantId, t.leaseId),
    tenantIsolation(),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: pk(),
    tenantId: tenantId(),
    invoiceId: uuid().notNull(),
    description: text().notNull(),
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    position: integer().notNull().default(0),
  },
  (t) => [index("invoice_lines_invoice_idx").on(t.tenantId, t.invoiceId), tenantIsolation()],
);

/** Money received against an invoice; TDS deducted by the payer counts towards settling it. */
export const invoicePayments = pgTable(
  "invoice_payments",
  {
    id: pk(),
    tenantId: tenantId(),
    invoiceId: uuid().notNull(),
    receivedOn: date().notNull(),
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    tdsPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    mode: paymentMode().notNull().default("neft"),
    reference: text(),
    /** M22: the day the payer's TDS certificate (Form 16A) came in; null while it is awaited. */
    tdsCertificateOn: date(),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("invoice_payments_invoice_idx").on(t.tenantId, t.invoiceId), tenantIsolation()],
);

/**
 * M22 brokerage collections: a note each time someone chases an open invoice, with the date the
 * payer promised and when to follow up next. The latest note's dates drive the collections list
 * and the follow-up reminder.
 */
export const invoiceFollowups = pgTable(
  "invoice_followups",
  {
    id: pk(),
    tenantId: tenantId(),
    invoiceId: uuid().notNull(),
    note: text().notNull(),
    promisedOn: date(),
    nextOn: date(),
    /** Set when the follow-up reminder for nextOn went out, so it is sent once. */
    remindedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("invoice_followups_invoice_idx").on(t.tenantId, t.invoiceId, t.createdAt),
    index("invoice_followups_next_idx").on(t.tenantId, t.nextOn),
    tenantIsolation(),
  ],
);
