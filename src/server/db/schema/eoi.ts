/**
 * M43 pre-launch EOI.
 *
 * `eois`: a buyer's expression of interest in a project before it launches: the refundable token
 * (paise, with the payment mode and cheque number or UTR, never a bank account), the buyer's wishes
 * (BHK, tower, floor band, budget), a queue number unique per project, and how it ended: turned
 * into a booking (`converted`) or the token returned (`refunded`). Notes are free text checked for
 * Aadhaar-shaped numbers. The project's EOI window, default token and launch date live on
 * `projects`.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { EoiStatus, FloorBand } from "@/lib/eoi";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { bookings, paymentMode } from "./bookings";
import { leads } from "./crm";
import { projects, towers } from "./inventory";

export const eois = pgTable(
  "eois",
  {
    id: pk(),
    tenantId: tenantId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    queueNo: integer().notNull(),
    tokenPaise: bigint({ mode: "bigint" }).notNull(),
    paidOn: date().notNull(),
    mode: paymentMode().notNull(),
    /** Cheque number or UTR. Not an account number. */
    reference: text(),
    bhk: integer()
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    towerId: uuid().references(() => towers.id, { onDelete: "set null" }),
    floorBand: text().$type<FloorBand>().notNull().default("any"),
    budgetMaxPaise: bigint({ mode: "bigint" }),
    notes: text(),
    status: text().$type<EoiStatus>().notNull().default("active"),
    bookingId: uuid().references(() => bookings.id, { onDelete: "set null" }),
    convertedOn: date(),
    refundedOn: date(),
    refundPaise: bigint({ mode: "bigint" }),
    refundReference: text(),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("eois_queue_uq").on(t.tenantId, t.projectId, t.queueNo),
    uniqueIndex("eois_active_lead_uq")
      .on(t.tenantId, t.projectId, t.leadId)
      .where(sql`status = 'active'`),
    index("eois_lead_idx").on(t.tenantId, t.leadId),
    tenantIsolation(),
  ],
);
