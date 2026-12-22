/**
 * M35 duplicate cleanup.
 *
 * `duplicate_pairs`: two leads that look like the same buyer, found by the daily scan (same contact,
 * a shared phone or email blind index, or the same full name). Stored once per pair with
 * `lead_a < lead_b`; a pair someone dismissed stays dismissed.
 */
import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { DuplicateReason, DuplicateStatus } from "@/lib/duplicates";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";
import { leads } from "./crm";

export const duplicatePairs = pgTable(
  "duplicate_pairs",
  {
    id: pk(),
    tenantId: tenantId(),
    leadA: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    leadB: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    reason: text().$type<DuplicateReason>().notNull(),
    status: text().$type<DuplicateStatus>().notNull().default("open"),
    decidedBy: uuid(),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("duplicate_pairs_uq").on(t.tenantId, t.leadA, t.leadB),
    index("duplicate_pairs_open_idx").on(t.tenantId, t.status),
    check("duplicate_pairs_order", sql`${t.leadA} < ${t.leadB}`),
    tenantIsolation(),
  ],
);
