/**
 * Inventory core needed by M1 seed data. M5 extends this with towers, floors, units, media and
 * price sheets.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const projectStatus = pgEnum("project_status", [
  "pre_launch",
  "under_construction",
  "ready_to_move",
]);
export const propertyType = pgEnum("property_type", [
  "apartment",
  "villa",
  "row_house",
  "plot",
  "penthouse",
  "office",
  "shop",
]);

/** A tenant's record of a developer. linked_tenant_id lets Phase 2 connect it to a developer tenant. */
export const developers = pgTable(
  "developers",
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    gstin: text(),
    stateCode: text(),
    website: text(),
    linkedTenantId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("developers_tenant_name_idx").on(t.tenantId, t.name), tenantIsolation()],
);

export const projects = pgTable(
  "projects",
  {
    id: pk(),
    tenantId: tenantId(),
    developerId: uuid().references(() => developers.id),
    name: text().notNull(),
    locality: text().notNull(),
    city: text().notNull().default("Ahmedabad"),
    reraNumber: text(),
    status: projectStatus().notNull().default("under_construction"),
    propertyType: propertyType().notNull().default("apartment"),
    bhkOptions: integer()
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    minPricePaise: bigint({ mode: "bigint" }),
    maxPricePaise: bigint({ mode: "bigint" }),
    possessionDate: date(),
    lat: doublePrecision(),
    lng: doublePrecision(),
    /** Phase 2: set when a developer tenant owns this project and shares it. */
    ownerTenantId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("projects_tenant_locality_idx").on(t.tenantId, t.locality),
    index("projects_tenant_name_idx").on(t.tenantId, t.name),
    tenantIsolation(),
  ],
);
