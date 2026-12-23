/**
 * M42 possession and handover.
 *
 * `possessions`: one row per booking once anyone works on its handover: the developer's
 * possession offer date, the snag inspection date, the handover checklist (item → date done),
 * the keys handed over, and which reminders went out (30 and 7 days before
 * `bookings.possession_on`, which stays the one possession date). The status is worked out from
 * these, never stored. Notes are free text checked for Aadhaar-shaped numbers.
 * `snag_items`: things to fix in the flat before or after the keys, reported by staff or by the
 * buyer from their page, with who fixed or accepted them. No phone, email or ID numbers.
 */
import { date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { Checklist, SnagRoom, SnagSource, SnagStatus } from "@/lib/possession";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { bookings } from "./bookings";

export const possessions = pgTable(
  "possessions",
  {
    id: pk(),
    tenantId: tenantId(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    /** The developer's possession letter or offer. */
    offerOn: date(),
    /** The day the buyer and agent walk the flat for snags. */
    inspectionOn: date(),
    checklist: jsonb().$type<Checklist>().notNull().default({}),
    handedOverOn: date(),
    keysCount: integer(),
    handedOverBy: uuid(),
    notes: text(),
    /** The day each reminder went out (staff notification and buyer email). */
    reminded30On: date(),
    reminded7On: date(),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("possessions_booking_idx").on(t.tenantId, t.bookingId), tenantIsolation()],
);

export const snagItems = pgTable(
  "snag_items",
  {
    id: pk(),
    tenantId: tenantId(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    room: text().$type<SnagRoom>().notNull(),
    description: text().notNull(),
    status: text().$type<SnagStatus>().notNull().default("open"),
    source: text().$type<SnagSource>().notNull(),
    /** Staff member who added it; null when the buyer reported it from their page. */
    reportedBy: uuid(),
    fixedOn: date(),
    fixedBy: uuid(),
    acceptedOn: date(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("snag_items_booking_idx").on(t.tenantId, t.bookingId, t.createdAt),
    index("snag_items_status_idx").on(t.tenantId, t.status),
    tenantIsolation(),
  ],
);

export type Possession = typeof possessions.$inferSelect;
export type SnagItem = typeof snagItems.$inferSelect;
