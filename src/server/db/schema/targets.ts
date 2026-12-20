/**
 * M23 team targets and incentives. Targets are per member and month (visits done, bookings and
 * booking value). Incentives are worked out from confirmed bookings by the firm's plan, then
 * approved and paid by Accounts. Staff ids and amounts only: no customer personal data.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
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
import { INCENTIVE_KINDS, INCENTIVE_STATUSES } from "@/lib/targets";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const incentiveKind = pgEnum("incentive_kind", INCENTIVE_KINDS);
export const incentiveStatus = pgEnum("incentive_status", INCENTIVE_STATUSES);

export const salesTargets = pgTable(
  "sales_targets",
  {
    id: pk(),
    tenantId: tenantId(),
    userId: uuid().notNull(),
    /** First day of the month. */
    month: date().notNull(),
    visits: integer().notNull().default(0),
    bookings: integer().notNull().default(0),
    valuePaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    setBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("sales_targets_member_month_uq").on(t.tenantId, t.userId, t.month),
    index("sales_targets_month_idx").on(t.tenantId, t.month),
    tenantIsolation(),
  ],
);

export const incentives = pgTable(
  "incentives",
  {
    id: pk(),
    tenantId: tenantId(),
    userId: uuid().notNull(),
    month: date().notNull(),
    kind: incentiveKind().notNull(),
    /** The booking it is on (kind booking); null for a target bonus. */
    bookingId: uuid(),
    /** Brokerage it was worked out on, and the share, as they stood. */
    basePaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    shareBps: integer().notNull().default(0),
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    status: incentiveStatus().notNull().default("pending"),
    approvedBy: uuid(),
    approvedAt: timestamp({ withTimezone: true }),
    paidOn: date(),
    reference: text(),
    cancelReason: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("incentives_month_idx").on(t.tenantId, t.month),
    index("incentives_user_idx").on(t.tenantId, t.userId, t.month),
    tenantIsolation(),
  ],
);
