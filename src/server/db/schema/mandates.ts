/**
 * M15 developer mandates. A mandate is a builder's agreement for the firm to sell a project for a
 * period: exclusive or not, with targets (units and value), commission slabs by the number of units
 * sold under it, and a block of units set aside for the firm (`units.mandate_id`). No personal data.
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
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { MANDATE_KINDS, type CommissionSlab } from "@/lib/mandates";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const mandateKind = pgEnum("mandate_kind", MANDATE_KINDS);

export const mandates = pgTable(
  "mandates",
  {
    id: pk(),
    tenantId: tenantId(),
    developerId: uuid().notNull(),
    projectId: uuid().notNull(),
    kind: mandateKind().notNull().default("non_exclusive"),
    startsOn: date().notNull(),
    /** Last day of the mandate. */
    endsOn: date().notNull(),
    targetUnits: integer(),
    targetValuePaise: bigint({ mode: "bigint" }),
    /** Rate by the Nth unit sold under the mandate, ascending; the first slab starts at unit 1. */
    commissionSlabs: jsonb()
      .$type<CommissionSlab[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    notes: text(),
    endingNudgedAt: timestamp({ withTimezone: true }),
    endedNudgedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("mandates_project_idx").on(t.tenantId, t.projectId, t.startsOn),
    index("mandates_end_idx").on(t.tenantId, t.endsOn),
    tenantIsolation(),
  ],
);
