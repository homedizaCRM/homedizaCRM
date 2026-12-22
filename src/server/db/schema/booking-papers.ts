/**
 * M28 booking papers. `paper_templates` holds a firm's wording per kind (versioned); without a row
 * the built-in wording is used. `booking_papers` is one booking form or allotment letter, kept as a
 * snapshot (values, wording and schedule as they were), with its buyer acceptance. The one-time
 * code to accept is stored only as a keyed hash. No phone, email or PAN in either table.
 */
import { sql } from "drizzle-orm";
import {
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
import { PAPER_KINDS, PAPER_STATUSES, type PaperSnapshot } from "@/lib/booking-papers";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const paperKind = pgEnum("paper_kind", PAPER_KINDS);
export const paperStatus = pgEnum("paper_status", PAPER_STATUSES);
export const paperCodeChannel = pgEnum("paper_code_channel", ["sms", "email"]);

export const paperTemplates = pgTable(
  "paper_templates",
  {
    tenantId: tenantId(),
    kind: paperKind().notNull(),
    body: text().notNull(),
    version: integer().notNull().default(1),
    updatedBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.kind] }), tenantIsolation()],
);

export const bookingPapers = pgTable(
  "booking_papers",
  {
    id: pk(),
    tenantId: tenantId(),
    bookingId: uuid().notNull(),
    leadId: uuid().notNull(),
    kind: paperKind().notNull(),
    number: text().notNull(),
    status: paperStatus().notNull().default("draft"),
    /** The firm template version used; 0 = the built-in wording. */
    templateVersion: integer().notNull().default(0),
    snapshot: jsonb().$type<PaperSnapshot>().notNull(),
    /** sha256 of the snapshot as sent; acceptance is for exactly this content. */
    contentHash: text(),
    sentAt: timestamp({ withTimezone: true }),
    sentBy: uuid(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedVia: paperCodeChannel(),
    declinedAt: timestamp({ withTimezone: true }),
    declineReason: text(),
    withdrawnAt: timestamp({ withTimezone: true }),
    withdrawnBy: uuid(),
    /** The latest one-time code to accept (keyed hash), when it ends, and the sending window. */
    codeHash: text(),
    codeExpiresAt: timestamp({ withTimezone: true }),
    codeChannel: paperCodeChannel(),
    codeWindowAt: timestamp({ withTimezone: true }),
    codesSent: integer().notNull().default(0),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("booking_papers_number_idx").on(t.tenantId, t.number),
    index("booking_papers_booking_idx").on(t.tenantId, t.bookingId),
    index("booking_papers_lead_idx").on(t.tenantId, t.leadId),
    // One live paper of each kind per booking.
    uniqueIndex("booking_papers_live_idx")
      .on(t.tenantId, t.bookingId, t.kind)
      .where(sql`status in ('draft', 'sent', 'accepted')`),
    tenantIsolation(),
  ],
);
