/**
 * M26 cost sheets and quotes. A quote is a priced flat for one lead, kept exactly as it was quoted
 * (every line, rate and tax), with a secret link for the buyer (only its hash is stored).
 */
import {
  bigint,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { QUOTE_STATUSES, type QuoteBreakdown } from "@/lib/quotes";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const quoteStatus = pgEnum("quote_status", QUOTE_STATUSES);

export const quotes = pgTable(
  "quotes",
  {
    id: pk(),
    tenantId: tenantId(),
    number: text().notNull(),
    leadId: uuid().notNull(),
    unitId: uuid(),
    projectId: uuid(),
    status: quoteStatus().notNull().default("open"),
    breakdown: jsonb().$type<QuoteBreakdown>().notNull(),
    agreementPaise: bigint({ mode: "bigint" }).notNull(),
    totalPaise: bigint({ mode: "bigint" }).notNull(),
    validTill: date().notNull(),
    /** A line from the agent, shown to the buyer. No buyer details. */
    note: text(),
    tokenHash: text(),
    /** The link's secret, encrypted with the firm's key, so staff can copy or resend it. */
    tokenEnc: text(),
    viewCount: integer().notNull().default(0),
    lastViewedAt: timestamp({ withTimezone: true }),
    sentAt: timestamp({ withTimezone: true }),
    bookingId: uuid(),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("quotes_number_uq").on(t.tenantId, t.number),
    uniqueIndex("quotes_token_uq").on(t.tenantId, t.tokenHash),
    index("quotes_lead_idx").on(t.tenantId, t.leadId),
    index("quotes_unit_idx").on(t.tenantId, t.unitId),
    tenantIsolation(),
  ],
);
