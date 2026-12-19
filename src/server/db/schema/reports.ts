/**
 * M8 custom fields and reports. A firm defines extra fields for leads, contacts, projects, units
 * and bookings; values live in each row's `custom` jsonb, keyed by the field key, and are
 * validated by a Zod schema built from the definitions. Saved reports keep a report-builder spec.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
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
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const CUSTOM_ENTITIES = ["lead", "contact", "project", "unit", "booking"] as const;
export const customEntity = pgEnum("custom_entity", CUSTOM_ENTITIES);
export const CUSTOM_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "select",
  "multiselect",
  "boolean",
  "file",
] as const;
export const customFieldType = pgEnum("custom_field_type", CUSTOM_FIELD_TYPES);

export const customFieldDefs = pgTable(
  "custom_field_defs",
  {
    id: pk(),
    tenantId: tenantId(),
    entity: customEntity().notNull(),
    /** Stable machine key (snake_case); the jsonb key on the entity row. Never reused. */
    key: text().notNull(),
    label: text().notNull(),
    type: customFieldType().notNull(),
    /** Choices for select and multiselect. */
    options: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    required: boolean().notNull().default(false),
    position: integer().notNull().default(0),
    /** Archived fields keep their stored values but are hidden from forms. */
    archivedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("custom_field_defs_key_uq").on(t.tenantId, t.entity, t.key),
    index("custom_field_defs_entity_idx").on(t.tenantId, t.entity, t.position),
    tenantIsolation(),
  ],
);

export const REPORT_ENTITIES = ["leads", "bookings", "visits", "tasks"] as const;
export const reportEntity = pgEnum("report_entity", REPORT_ENTITIES);

export const savedReports = pgTable(
  "saved_reports",
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    entity: reportEntity().notNull(),
    /** Report-builder spec (filters, group by, measure), validated by Zod on read and write. */
    spec: jsonb().$type<Record<string, unknown>>().notNull(),
    /** null = shared with everyone in the firm who can read reports. */
    userId: uuid(),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("saved_reports_tenant_idx").on(t.tenantId, t.createdAt), tenantIsolation()],
);
