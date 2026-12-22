/**
 * M25 home loan desk. One loan file per booking: lender, amounts asked, sanctioned and paid out,
 * the document checklist (received or not, never the documents or their numbers), the next
 * follow-up, and the referral fee the bank pays the firm.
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
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { LOAN_CASE_STATUSES, type LoanChecklistItem } from "@/lib/loans";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const loanCaseStatus = pgEnum("loan_case_status", LOAN_CASE_STATUSES);

export const loanCases = pgTable(
  "loan_cases",
  {
    id: pk(),
    tenantId: tenantId(),
    bookingId: uuid().notNull(),
    status: loanCaseStatus().notNull().default("docs_pending"),
    bank: text().notNull(),
    branch: text(),
    /** The bank's contact person (a name; no number is kept here). */
    bankerName: text(),
    appliedPaise: bigint({ mode: "bigint" }),
    sanctionedPaise: bigint({ mode: "bigint" }),
    disbursedPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    /** Annual interest rate in basis points (8.5 % = 850) and tenure in months. */
    rateBps: integer(),
    tenureMonths: integer(),
    appliedOn: date(),
    sanctionedOn: date(),
    sanctionValidTill: date(),
    closedReason: text(),
    checklist: jsonb().$type<LoanChecklistItem[]>().notNull().default([]),
    nextOn: date(),
    nextNote: text(),
    /** The follow-up day already reminded about, and when the sanction-expiry warning went out. */
    remindedOn: date(),
    sanctionWarnedOn: date(),
    /** Referral fee from the bank: rate in basis points, and when and how much came in. */
    feeBps: integer().notNull().default(0),
    feeReceivedOn: date(),
    feeReceivedPaise: bigint({ mode: "bigint" }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("loan_cases_booking_uq").on(t.tenantId, t.bookingId),
    index("loan_cases_tenant_status_idx").on(t.tenantId, t.status),
    index("loan_cases_tenant_next_idx").on(t.tenantId, t.nextOn),
    tenantIsolation(),
  ],
);
