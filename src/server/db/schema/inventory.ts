/**
 * Inventory: developers, projects, towers, units, price sheets and project media (M5).
 * Floors are not a table: a tower has `total_floors` and each unit its `floor`, which is all the
 * stacking plan needs. Rental columns and `owner_id` on units are Phase 2 (nullable, unused).
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { FURNISHINGS, UNIT_STATUSES } from "@/lib/inventory-options";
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
    /** M5: marketing copy, street address, amenities (keys from AMENITIES or custom text). */
    description: text(),
    address: text(),
    amenities: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    archivedAt: timestamp({ withTimezone: true }),
    /** Phase 2: set when a developer tenant owns this project and shares it. */
    ownerTenantId: uuid(),
    /** M8: custom field values keyed by custom_field_defs.key. */
    custom: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** M43: taking pre-launch EOIs, the usual token, and the launch day. */
    eoiOpen: boolean().notNull().default(false),
    eoiTokenPaise: bigint({ mode: "bigint" }),
    launchOn: date(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("projects_tenant_locality_idx").on(t.tenantId, t.locality),
    index("projects_tenant_name_idx").on(t.tenantId, t.name),
    tenantIsolation(),
  ],
);

// ---- M5 ------------------------------------------------------------------------------------------

export const listingKind = pgEnum("listing_kind", ["primary", "resale", "rental"]);
export const unitStatus = pgEnum("unit_status", UNIT_STATUSES);
export const facing = pgEnum("facing", [
  "east",
  "west",
  "north",
  "south",
  "north_east",
  "north_west",
  "south_east",
  "south_west",
]);
export const furnishing = pgEnum("furnishing", FURNISHINGS);
export const priceBasis = pgEnum("price_basis", ["carpet", "super"]);
export const mediaKind = pgEnum("media_kind", [
  "photo",
  "brochure",
  "floor_plan",
  "price_list",
  "other",
]);

export const towers = pgTable(
  "towers",
  {
    id: pk(),
    tenantId: tenantId(),
    projectId: uuid().notNull(),
    name: text().notNull(),
    totalFloors: integer().notNull(),
    possessionDate: date(),
    position: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("towers_project_name_uq").on(t.tenantId, t.projectId, t.name),
    tenantIsolation(),
  ],
);

/**
 * A sellable unit. Primary units belong to a project (and usually a tower); resale units may have
 * no project and carry their own society and locality. Price is the agreement value in paise
 * before GST and stamp duty.
 */
export const units = pgTable(
  "units",
  {
    id: pk(),
    tenantId: tenantId(),
    listingKind: listingKind().notNull().default("primary"),
    projectId: uuid(),
    towerId: uuid(),
    unitNumber: text().notNull(),
    floor: integer(),
    bhk: integer(),
    propertyType: propertyType().notNull().default("apartment"),
    carpetSqft: numeric({ precision: 10, scale: 2, mode: "number" }),
    superSqft: numeric({ precision: 10, scale: 2, mode: "number" }),
    facing: facing(),
    pricePaise: bigint({ mode: "bigint" }),
    status: unitStatus().notNull().default("available"),
    holdUntil: timestamp({ withTimezone: true }),
    holdBy: uuid(),
    holdNote: text(),
    /** Resale: where it is, since there may be no project row. */
    society: text(),
    locality: text(),
    city: text(),
    ageYears: integer(),
    parkings: integer(),
    notes: text(),
    /** M11 rentals and owner listings: monthly rent, deposit and maintenance in paise; owner is a contact. */
    rentPaise: bigint({ mode: "bigint" }),
    depositPaise: bigint({ mode: "bigint" }),
    maintenancePaise: bigint({ mode: "bigint" }),
    furnishing: furnishing(),
    availableFrom: date(),
    ownerId: uuid(),
    /** M15: the developer mandate whose block this unit is in (primary units only). */
    mandateId: uuid(),
    createdBy: uuid(),
    /** M8: custom field values keyed by custom_field_defs.key. */
    custom: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("units_project_idx").on(t.tenantId, t.projectId, t.status),
    index("units_tower_idx").on(t.tenantId, t.towerId),
    index("units_kind_status_idx").on(t.tenantId, t.listingKind, t.status),
    tenantIsolation(),
  ],
);

export type PriceCharge = { label: string; kind: "per_sqft" | "fixed"; amountPaise: string };

/** A project's price list. One is active; units are priced from it with `applyPriceSheet`. */
export const priceSheets = pgTable(
  "price_sheets",
  {
    id: pk(),
    tenantId: tenantId(),
    projectId: uuid().notNull(),
    name: text().notNull(),
    effectiveFrom: date().notNull(),
    basis: priceBasis().notNull().default("carpet"),
    baseRatePaise: bigint({ mode: "bigint" }).notNull(),
    floorRisePaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    floorRiseFrom: integer().notNull().default(1),
    /** Extra charges: per sq ft (PLC, development) or fixed (parking, club). Amounts as strings of paise. */
    charges: jsonb().$type<PriceCharge[]>().notNull().default([]),
    gstBps: integer().notNull().default(500),
    stampDutyBps: integer().notNull().default(490),
    activatedAt: timestamp({ withTimezone: true }),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("price_sheets_project_idx").on(t.tenantId, t.projectId), tenantIsolation()],
);

/** Photos, brochures and floor plans for a project, in the private bucket. Not personal data. */
export const projectMedia = pgTable(
  "project_media",
  {
    id: pk(),
    tenantId: tenantId(),
    projectId: uuid().notNull(),
    kind: mediaKind().notNull(),
    title: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    storageKey: text().notNull(),
    position: integer().notNull().default(0),
    uploadedBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index("project_media_project_idx").on(t.tenantId, t.projectId), tenantIsolation()],
);
