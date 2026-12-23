import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { diff, record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  developers,
  leases,
  priceSheets,
  projectMedia,
  projects,
  towers,
  units,
  type PriceCharge,
  listingPhotos,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, canSaveListing, ForbiddenError, type PolicySubject } from "@/server/policy";

type Subject = PolicySubject & { tenantId: string };
import { deleteObject, objectKey, putObject, storageEnabled } from "@/server/storage";
import { parseSpreadsheet } from "./imports";
import { getVisibleOwner } from "./owners";
import { baseType, sniffType } from "@/lib/file-sniff";
import { parseINR } from "@/lib/format";
import { parseMapPin } from "@/lib/geo";
import {
  AMENITIES,
  FACINGS,
  HOLD_HOURS,
  MAX_MEDIA_BYTES,
  MAX_TOWER_FLOORS,
  MAX_UNITS_PER_FILE,
  MEDIA_KINDS,
  MEDIA_TYPES,
  PROJECT_STATUSES,
  PROPERTY_TYPES,
  FURNISHINGS,
  type Facing,
  type Furnishing,
  type UnitStatus,
} from "@/lib/inventory-options";
import { parsePercent, priceUnit, type SheetInput } from "@/lib/pricing";
import { uuidv7 } from "@/lib/uuid";
import { recordPriceEvents } from "./price-events";
import { freeText, GSTIN, noAadhaar } from "@/lib/validation";

// ---- Shared input pieces ----------------------------------------------------------------------------

const text = (min: number, max: number) => z.string().trim().min(min).max(max).pipe(noAadhaar);
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .pipe(noAadhaar)
    .transform((v) => v || null)
    .nullable()
    .optional();
export const optDate = z
  .union([z.iso.date(), z.literal("")])
  .transform((v) => v || null)
  .nullable()
  .optional();
export const optInt = (min: number, max: number) =>
  z
    .union([z.coerce.number().int().min(min).max(max), z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();
const optArea = z
  .union([z.coerce.number().positive().max(1_000_000), z.literal("")])
  .transform((v) => (v === "" ? null : Math.round(v * 100) / 100))
  .nullable()
  .optional();
/** "96 L", "1.2 Cr", "85,00,000" → paise. */
export const money = z
  .string()
  .trim()
  .max(30)
  .transform((v, c) => {
    if (!v) return null;
    const p = parseINR(v);
    if (p === null) {
      c.addIssue({ code: "custom", message: "Enter an amount like 96 L or 1.2 Cr." });
      return z.NEVER;
    }
    return p;
  });
export const requiredMoney = z
  .string()
  .trim()
  .max(30)
  .transform((v, c) => {
    const p = parseINR(v);
    if (p === null) {
      c.addIssue({ code: "custom", message: "Enter an amount, e.g. 6500." });
      return z.NEVER;
    }
    return p;
  });
const percent = z
  .string()
  .trim()
  .transform((v, c) => {
    const b = parsePercent(v || "0");
    if (b === null) {
      c.addIssue({ code: "custom", message: "Enter a percentage like 5 or 4.9." });
      return z.NEVER;
    }
    return b;
  });

const str = (v: bigint | null) => (v === null ? null : v.toString());

// ---- Developers -------------------------------------------------------------------------------------

export const developerInput = z.object({
  name: text(2, 120),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => !v || GSTIN.test(v), "Enter a valid 15-character GSTIN.")
    .transform((v) => v || null)
    .nullable()
    .optional(),
  website: z
    .union([z.url().max(200), z.literal("")])
    .transform((v) => v || null)
    .nullable()
    .optional(),
});

export async function saveDeveloper(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  developerId: string | null,
  input: z.infer<typeof developerInput>,
) {
  const values = {
    name: input.name,
    gstin: input.gstin ?? null,
    stateCode: input.gstin ? input.gstin.slice(0, 2) : null,
    website: input.website ?? null,
  };
  if (!developerId) {
    const id = uuidv7();
    await tx.insert(developers).values({ id, tenantId: ctx.tenantId, ...values });
    await record(tx, actor, {
      action: "developer.create",
      entityType: "developer",
      entityId: id,
      after: values,
    });
    return { id };
  }
  const [before] = await tx.select().from(developers).where(eq(developers.id, developerId));
  if (!before) throw new NotFoundError();
  await tx.update(developers).set(values).where(eq(developers.id, developerId));
  await record(tx, actor, {
    action: "developer.update",
    entityType: "developer",
    entityId: developerId,
    ...diff(
      { name: before.name, gstin: before.gstin, website: before.website },
      { name: values.name, gstin: values.gstin, website: values.website },
    ),
  });
  return { id: developerId };
}

// ---- Projects ---------------------------------------------------------------------------------------

export const projectInput = z.object({
  name: text(2, 120),
  developerId: z
    .union([z.uuid(), z.literal("")])
    .transform((v) => v || null)
    .nullable()
    .optional(),
  locality: text(2, 80),
  city: text(2, 60).default("Ahmedabad"),
  address: optText(300),
  reraNumber: z
    .string()
    .trim()
    .max(60)
    .regex(/^[A-Za-z0-9/\-. ]*$/, "Use letters, numbers, / and - only.")
    .transform((v) => v.toUpperCase() || null)
    .nullable()
    .optional(),
  status: z.enum(PROJECT_STATUSES),
  propertyType: z.enum(PROPERTY_TYPES),
  possessionDate: optDate,
  description: z
    .string()
    .trim()
    .max(3000)
    .pipe(noAadhaar)
    .transform((v) => v || null)
    .nullable()
    .optional(),
  amenities: z
    .array(z.string().trim().min(2).max(40).pipe(noAadhaar))
    .max(40)
    .default([])
    .transform((a) => [...new Set(a)]),
  mapPin: z
    .string()
    .trim()
    .max(2000)
    .transform((v, c) => {
      if (!v) return null;
      const p = parseMapPin(v);
      if (!p) {
        c.addIssue({
          code: "custom",
          message: "Paste a Google Maps link or coordinates like 23.0896, 72.5951.",
        });
        return z.NEVER;
      }
      return p;
    })
    .nullable()
    .optional(),
  /** Price range and BHK, used only while the project has no units. */
  minPrice: money.optional(),
  maxPrice: money.optional(),
  bhkOptions: z.array(z.number().int().min(1).max(10)).max(10).default([]),
});
export type ProjectInput = z.infer<typeof projectInput>;

/** Known amenity keys stay keys; anything else is kept as the firm's own text. */
export const isAmenityKey = (v: string): v is (typeof AMENITIES)[number] =>
  (AMENITIES as readonly string[]).includes(v);

async function assertDeveloper(tx: Tx, developerId: string | null | undefined) {
  if (!developerId) return;
  const [d] = await tx
    .select({ id: developers.id })
    .from(developers)
    .where(eq(developers.id, developerId));
  if (!d)
    throw new ValidationError("Pick a developer from the list.", {
      developerId: ["Pick a developer from the list."],
    });
}

export async function getProjectRow(tx: Tx, projectId: string) {
  const [p] = await tx.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!p) throw new NotFoundError();
  return p;
}

const auditableProject = (p: {
  name: string;
  developerId: string | null;
  locality: string;
  city: string;
  reraNumber: string | null;
  status: string;
  propertyType: string;
  possessionDate: string | null;
  amenities: string[];
  lat: number | null;
  lng: number | null;
  minPricePaise: bigint | null;
  maxPricePaise: bigint | null;
  bhkOptions: number[];
}) => ({
  name: p.name,
  developerId: p.developerId,
  locality: p.locality,
  city: p.city,
  reraNumber: p.reraNumber,
  status: p.status,
  propertyType: p.propertyType,
  possessionDate: p.possessionDate,
  amenities: p.amenities,
  pin: p.lat === null ? null : `${p.lat},${p.lng}`,
  minPrice: str(p.minPricePaise),
  maxPrice: str(p.maxPricePaise),
  bhkOptions: p.bhkOptions,
});

export async function saveProject(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  projectId: string | null,
  input: ProjectInput,
) {
  await assertDeveloper(tx, input.developerId);
  if (input.minPrice && input.maxPrice && input.minPrice > input.maxPrice)
    throw new ValidationError("The lowest price is above the highest.", {
      maxPrice: ["Must be at least the lowest price."],
    });
  const values = {
    name: input.name,
    developerId: input.developerId ?? null,
    locality: input.locality,
    city: input.city,
    address: input.address ?? null,
    reraNumber: input.reraNumber ?? null,
    status: input.status,
    propertyType: input.propertyType,
    possessionDate: input.possessionDate ?? null,
    description: input.description ?? null,
    amenities: input.amenities,
    lat: input.mapPin?.lat ?? null,
    lng: input.mapPin?.lng ?? null,
  };
  if (!projectId) {
    const id = uuidv7();
    const row = {
      id,
      tenantId: ctx.tenantId,
      ...values,
      minPricePaise: input.minPrice ?? null,
      maxPricePaise: input.maxPrice ?? null,
      bhkOptions: input.bhkOptions,
    };
    await tx.insert(projects).values(row);
    await record(tx, actor, {
      action: "project.create",
      entityType: "project",
      entityId: id,
      after: auditableProject(row),
    });
    return { id };
  }
  const before = await getProjectRow(tx, projectId);
  const hasUnits = await projectHasUnits(tx, projectId);
  const summary = hasUnits
    ? {}
    : {
        minPricePaise: input.minPrice ?? null,
        maxPricePaise: input.maxPrice ?? null,
        bhkOptions: input.bhkOptions,
      };
  await tx
    .update(projects)
    .set({ ...values, ...summary })
    .where(eq(projects.id, projectId));
  await record(tx, actor, {
    action: "project.update",
    entityType: "project",
    entityId: projectId,
    ...diff(auditableProject(before), auditableProject({ ...before, ...values, ...summary })),
  });
  return { id: projectId };
}

export async function setProjectArchived(
  tx: Tx,
  actor: AuditActor,
  projectId: string,
  archived: boolean,
) {
  const p = await getProjectRow(tx, projectId);
  await tx
    .update(projects)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(projects.id, p.id));
  await record(tx, actor, {
    action: archived ? "project.archive" : "project.restore",
    entityType: "project",
    entityId: p.id,
    after: { archived },
  });
  return { id: p.id };
}

async function projectHasUnits(tx: Tx, projectId: string) {
  const [u] = await tx
    .select({ id: units.id })
    .from(units)
    .where(eq(units.projectId, projectId))
    .limit(1);
  return Boolean(u);
}

/**
 * Once a project has units, its BHK list and price range come from them, so lists and matching
 * never disagree with the stacking plan.
 */
export async function refreshProjectSummary(tx: Tx, projectId: string) {
  const [s] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      bhk: sql<
        number[] | null
      >`array_agg(distinct ${units.bhk} order by ${units.bhk}) filter (where ${units.bhk} is not null)`,
      min: sql<string | null>`min(${units.pricePaise})::text`,
      max: sql<string | null>`max(${units.pricePaise})::text`,
    })
    .from(units)
    .where(and(eq(units.projectId, projectId), ne(units.status, "sold")));
  const [any] = await tx
    .select({ id: units.id })
    .from(units)
    .where(eq(units.projectId, projectId))
    .limit(1);
  if (!any) return;
  await tx
    .update(projects)
    .set({
      bhkOptions: s?.bhk ?? [],
      minPricePaise: s?.min ? BigInt(s.min) : null,
      maxPricePaise: s?.max ? BigInt(s.max) : null,
    })
    .where(eq(projects.id, projectId));
}

// ---- Towers -----------------------------------------------------------------------------------------

export const towerInput = z.object({
  name: text(1, 40),
  totalFloors: z.coerce.number().int().min(0).max(MAX_TOWER_FLOORS),
  possessionDate: optDate,
});

export async function saveTower(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  projectId: string,
  towerId: string | null,
  input: z.infer<typeof towerInput>,
) {
  await getProjectRow(tx, projectId);
  const clash = await tx
    .select({ id: towers.id })
    .from(towers)
    .where(
      and(
        eq(towers.projectId, projectId),
        sql`lower(${towers.name}) = lower(${input.name})`,
        towerId ? ne(towers.id, towerId) : undefined,
      ),
    )
    .limit(1);
  if (clash.length)
    throw new ValidationError("This project already has a tower with that name.", {
      name: ["Use another name."],
    });
  const values = {
    name: input.name,
    totalFloors: input.totalFloors,
    possessionDate: input.possessionDate ?? null,
  };
  if (!towerId) {
    const id = uuidv7();
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(towers)
      .where(eq(towers.projectId, projectId))) as [{ n: number }];
    await tx
      .insert(towers)
      .values({ id, tenantId: ctx.tenantId, projectId, position: n, ...values });
    await record(tx, actor, {
      action: "tower.create",
      entityType: "project",
      entityId: projectId,
      after: { towerId: id, ...values },
    });
    return { id };
  }
  const [before] = await tx
    .select()
    .from(towers)
    .where(and(eq(towers.id, towerId), eq(towers.projectId, projectId)));
  if (!before) throw new NotFoundError();
  const [top] = await tx
    .select({ f: sql<number | null>`max(${units.floor})` })
    .from(units)
    .where(eq(units.towerId, towerId));
  if (top?.f !== null && top?.f !== undefined && top.f > input.totalFloors)
    throw new ValidationError(`Units exist up to floor ${top.f}.`, {
      totalFloors: [`At least ${top.f}.`],
    });
  await tx.update(towers).set(values).where(eq(towers.id, towerId));
  await record(tx, actor, {
    action: "tower.update",
    entityType: "project",
    entityId: projectId,
    ...diff(
      {
        towerId,
        name: before.name,
        totalFloors: before.totalFloors,
        possessionDate: before.possessionDate,
      },
      { towerId, ...values },
    ),
  });
  return { id: towerId };
}

export async function deleteTower(tx: Tx, actor: AuditActor, towerId: string) {
  const [t] = await tx.select().from(towers).where(eq(towers.id, towerId));
  if (!t) throw new NotFoundError();
  const [u] = await tx
    .select({ id: units.id })
    .from(units)
    .where(eq(units.towerId, towerId))
    .limit(1);
  if (u) throw new ValidationError("Remove or move this tower's units first.");
  await tx.delete(towers).where(eq(towers.id, towerId));
  await record(tx, actor, {
    action: "tower.delete",
    entityType: "project",
    entityId: t.projectId,
    before: { towerId, name: t.name },
  });
  return { id: towerId };
}

// ---- Units ------------------------------------------------------------------------------------------

export const unitInput = z
  .object({
    listingKind: z.enum(["primary", "resale", "rental"]),
    projectId: z
      .union([z.uuid(), z.literal("")])
      .transform((v) => v || null)
      .nullable()
      .optional(),
    towerId: z
      .union([z.uuid(), z.literal("")])
      .transform((v) => v || null)
      .nullable()
      .optional(),
    unitNumber: text(1, 30),
    floor: optInt(-5, MAX_TOWER_FLOORS),
    bhk: optInt(1, 10),
    propertyType: z.enum(PROPERTY_TYPES),
    carpetSqft: optArea,
    superSqft: optArea,
    facing: z
      .union([z.enum(FACINGS), z.literal("")])
      .transform((v) => v || null)
      .nullable()
      .optional(),
    price: money.optional(),
    society: optText(120),
    locality: optText(80),
    city: optText(60),
    ageYears: optInt(0, 100),
    parkings: optInt(0, 20),
    /** M11 rentals: monthly rent, deposit and maintenance; furnishing; date it is free. */
    rent: money.optional(),
    deposit: money.optional(),
    maintenance: money.optional(),
    furnishing: z
      .union([z.enum(FURNISHINGS), z.literal("")])
      .transform((v) => v || null)
      .nullable()
      .optional(),
    availableFrom: optDate,
    /** M11: the owner (a contact marked as owner) of a resale or rental listing. */
    ownerId: z
      .union([z.uuid(), z.literal("")])
      .transform((v) => v || null)
      .nullable()
      .optional(),
    notes: z
      .string()
      .trim()
      .max(1000)
      .pipe(noAadhaar)
      .transform((v) => v || null)
      .nullable()
      .optional(),
  })
  .superRefine((v, c) => {
    if (v.listingKind === "primary" && !v.projectId)
      c.addIssue({ code: "custom", path: ["projectId"], message: "Pick the project." });
    if (v.listingKind !== "primary" && !v.projectId && !v.locality)
      c.addIssue({
        code: "custom",
        path: ["locality"],
        message: "Add the locality, or pick a project.",
      });
    if (v.listingKind === "rental" && !v.rent)
      c.addIssue({ code: "custom", path: ["rent"], message: "Add the monthly rent." });
    if (v.listingKind === "primary" && v.ownerId)
      c.addIssue({
        code: "custom",
        path: ["ownerId"],
        message: "Project units have no individual owner.",
      });
    if (v.carpetSqft && v.superSqft && v.superSqft < v.carpetSqft)
      c.addIssue({
        code: "custom",
        path: ["superSqft"],
        message: "Super built-up is usually larger than carpet.",
      });
  });
export type UnitInput = z.infer<typeof unitInput>;

export async function getUnitRow(tx: Tx, unitId: string) {
  const [u] = await tx.select().from(units).where(eq(units.id, unitId)).limit(1);
  if (!u) throw new NotFoundError();
  return u;
}

const auditableUnit = (u: {
  listingKind: string;
  projectId: string | null;
  towerId: string | null;
  unitNumber: string;
  floor: number | null;
  bhk: number | null;
  propertyType: string;
  carpetSqft: number | null;
  superSqft: number | null;
  facing: string | null;
  pricePaise: bigint | null;
  status: string;
  society: string | null;
  locality: string | null;
  rentPaise?: bigint | null;
  depositPaise?: bigint | null;
  maintenancePaise?: bigint | null;
  furnishing?: string | null;
  availableFrom?: string | null;
  ownerId?: string | null;
}) => ({
  listingKind: u.listingKind,
  projectId: u.projectId,
  towerId: u.towerId,
  unitNumber: u.unitNumber,
  floor: u.floor,
  bhk: u.bhk,
  propertyType: u.propertyType,
  carpetSqft: u.carpetSqft,
  superSqft: u.superSqft,
  facing: u.facing,
  price: str(u.pricePaise),
  status: u.status,
  society: u.society,
  locality: u.locality,
  rent: str(u.rentPaise ?? null),
  deposit: str(u.depositPaise ?? null),
  maintenance: str(u.maintenancePaise ?? null),
  furnishing: u.furnishing ?? null,
  availableFrom: u.availableFrom ?? null,
  ownerId: u.ownerId ?? null,
});

async function assertPlacement(
  tx: Tx,
  input: { projectId?: string | null; towerId?: string | null; floor?: number | null },
) {
  if (input.projectId) await getProjectRow(tx, input.projectId);
  if (!input.towerId) return;
  const [t] = await tx.select().from(towers).where(eq(towers.id, input.towerId));
  if (!t || t.projectId !== input.projectId)
    throw new ValidationError("Pick a tower of this project.", {
      towerId: ["Pick a tower of this project."],
    });
  if (input.floor !== null && input.floor !== undefined && input.floor > t.totalFloors)
    throw new ValidationError(`${t.name} has ${t.totalFloors} floors.`, {
      floor: [`Up to ${t.totalFloors}.`],
    });
}

async function assertUniqueNumber(
  tx: Tx,
  input: { projectId?: string | null; towerId?: string | null; unitNumber: string },
  exceptId: string | null,
) {
  if (!input.projectId) return;
  const [clash] = await tx
    .select({ id: units.id })
    .from(units)
    .where(
      and(
        eq(units.projectId, input.projectId),
        input.towerId ? eq(units.towerId, input.towerId) : isNull(units.towerId),
        sql`lower(${units.unitNumber}) = lower(${input.unitNumber})`,
        exceptId ? ne(units.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (clash)
    throw new ValidationError("That unit number already exists here.", {
      unitNumber: ["That unit number already exists here."],
    });
}

export async function saveUnit(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  unitId: string | null,
  input: UnitInput,
) {
  const placement = {
    projectId: input.projectId ?? null,
    towerId: input.projectId ? (input.towerId ?? null) : null,
  };
  await assertPlacement(tx, { ...placement, floor: input.floor });
  await assertUniqueNumber(tx, { ...placement, unitNumber: input.unitNumber }, unitId);
  const before = unitId ? await getUnitRow(tx, unitId) : null;
  if (
    !canSaveListing(ctx, input.listingKind) ||
    (before && !canSaveListing(ctx, before.listingKind))
  )
    throw new ForbiddenError("owner.manage");
  if (input.ownerId) await getVisibleOwner(tx, ctx, input.ownerId);
  const resale = input.listingKind !== "primary";
  const rental = input.listingKind === "rental";
  const values = {
    listingKind: input.listingKind,
    ...placement,
    unitNumber: input.unitNumber,
    floor: input.floor ?? null,
    bhk: input.bhk ?? null,
    propertyType: input.propertyType,
    carpetSqft: input.carpetSqft ?? null,
    superSqft: input.superSqft ?? null,
    facing: (input.facing ?? null) as Facing | null,
    pricePaise: rental ? null : (input.price ?? null),
    society: resale ? (input.society ?? null) : null,
    locality: resale ? (input.locality ?? null) : null,
    city: resale ? (input.city ?? null) : null,
    ageYears: resale ? (input.ageYears ?? null) : null,
    parkings: input.parkings ?? null,
    notes: input.notes ?? null,
    rentPaise: rental ? (input.rent ?? null) : null,
    depositPaise: rental ? (input.deposit ?? null) : null,
    maintenancePaise: rental ? (input.maintenance ?? null) : null,
    furnishing: rental ? ((input.furnishing ?? null) as Furnishing | null) : null,
    availableFrom: rental ? (input.availableFrom ?? null) : null,
    // Left as it was when the form does not carry an owner; project units never have one.
    ownerId: !resale
      ? null
      : input.ownerId === undefined
        ? (before?.ownerId ?? null)
        : input.ownerId,
  };
  let id = unitId;
  if (!id) {
    id = uuidv7();
    await tx.insert(units).values({ id, tenantId: ctx.tenantId, createdBy: ctx.userId, ...values });
    await record(tx, actor, {
      action: "unit.create",
      entityType: "unit",
      entityId: id,
      after: auditableUnit({ ...values, status: "available" }),
    });
    if (!rental)
      await recordPriceEvents(
        tx,
        actor,
        [
          {
            unitId: id,
            projectId: values.projectId,
            oldPaise: null,
            newPaise: values.pricePaise,
            added: true,
          },
        ],
        "edit",
      );
  } else if (before) {
    await tx.update(units).set(values).where(eq(units.id, id));
    await record(tx, actor, {
      action: "unit.update",
      entityType: "unit",
      entityId: id,
      ...diff(auditableUnit(before), auditableUnit({ ...before, ...values })),
    });
    await recordPriceEvents(
      tx,
      actor,
      [
        {
          unitId: id,
          projectId: values.projectId,
          oldPaise: before.pricePaise,
          newPaise: values.pricePaise,
        },
      ],
      "edit",
    );
    if (before.projectId && before.projectId !== values.projectId)
      await refreshProjectSummary(tx, before.projectId);
  }
  if (values.projectId) await refreshProjectSummary(tx, values.projectId);
  return { id };
}

export async function deleteUnit(tx: Tx, actor: AuditActor, unitId: string) {
  const u = await getUnitRow(tx, unitId);
  if (u.status === "booked" || u.status === "sold")
    throw new ValidationError("Booked and sold units stay on record.");
  const [leased] = await tx
    .select({ id: leases.id })
    .from(leases)
    .where(eq(leases.unitId, unitId))
    .limit(1);
  if (leased) throw new ValidationError("Homes with a lease stay on record.");
  // M30: the home's portal photos go with it (rows cascade; the files are removed here).
  const photoKeys = (
    await tx
      .select({ key: listingPhotos.storageKey })
      .from(listingPhotos)
      .where(eq(listingPhotos.unitId, unitId))
  ).map((r) => r.key);
  await tx.delete(units).where(eq(units.id, unitId));
  for (const key of photoKeys) await deleteObject(u.tenantId, key);
  await record(tx, actor, {
    action: "unit.delete",
    entityType: "unit",
    entityId: unitId,
    before: auditableUnit(u),
  });
  if (u.projectId) await refreshProjectSummary(tx, u.projectId);
  return { id: unitId };
}

// ---- Status and holds -------------------------------------------------------------------------------

export const holdInput = z.object({
  unitId: z.uuid(),
  hours: z.coerce
    .number()
    .int()
    .refine((h) => (HOLD_HOURS as readonly number[]).includes(h), "Pick a hold time."),
  note: freeText(200).optional(),
});

/** A hold past its time counts as available everywhere, before the sweep writes it back. */
export const effectiveStatus = sql<UnitStatus>`case when ${units.status} = 'hold' and ${units.holdUntil} < now() then 'available'::unit_status else ${units.status} end`;

export async function holdUnit(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.infer<typeof holdInput>,
  now = new Date(),
) {
  const u = await getUnitRow(tx, input.unitId);
  const expired = u.status === "hold" && u.holdUntil !== null && u.holdUntil < now;
  if (u.status !== "available" && !expired)
    throw new ValidationError("Only available units can be held.");
  const holdUntil = new Date(now.getTime() + input.hours * 3_600_000);
  // Guard against two people holding the same unit at once.
  const updated = await tx
    .update(units)
    .set({ status: "hold", holdUntil, holdBy: ctx.userId, holdNote: input.note || null })
    .where(
      and(
        eq(units.id, u.id),
        sql`(${units.status} = 'available' or (${units.status} = 'hold' and ${units.holdUntil} < ${now}))`,
      ),
    )
    .returning({ id: units.id });
  if (!updated.length)
    throw new ValidationError("Someone else just changed this unit. Refresh and try again.");
  await record(tx, actor, {
    action: "unit.hold",
    entityType: "unit",
    entityId: u.id,
    after: { holdUntil: holdUntil.toISOString(), hours: input.hours },
  });
  return { id: u.id, holdUntil };
}

export async function releaseUnit(tx: Tx, ctx: Subject, actor: AuditActor, unitId: string) {
  const u = await getUnitRow(tx, unitId);
  if (u.status !== "hold") throw new ValidationError("This unit isn't on hold.");
  if (u.holdBy !== ctx.userId && !can(ctx, "inventory.manage"))
    throw new ValidationError("Only the person holding it or an inventory manager can release it.");
  await tx
    .update(units)
    .set({ status: "available", holdUntil: null, holdBy: null, holdNote: null })
    .where(eq(units.id, u.id));
  await record(tx, actor, {
    action: "unit.release",
    entityType: "unit",
    entityId: u.id,
    before: { status: "hold", holdBy: u.holdBy },
  });
  return { id: u.id };
}

export const statusInput = z.object({
  unitId: z.uuid(),
  status: z.enum(["available", "blocked", "booked", "sold", "rented"]),
});

/** Inventory managers mark units blocked, booked or sold by hand (M7 bookings will do it too). */
export async function setUnitStatus(tx: Tx, actor: AuditActor, input: z.infer<typeof statusInput>) {
  const u = await getUnitRow(tx, input.unitId);
  if (u.status === input.status) return { id: u.id };
  await tx
    .update(units)
    .set({ status: input.status, holdUntil: null, holdBy: null, holdNote: null })
    .where(eq(units.id, u.id));
  await record(tx, actor, {
    action: "unit.status",
    entityType: "unit",
    entityId: u.id,
    before: { status: u.status },
    after: { status: input.status },
  });
  if (u.projectId) await refreshProjectSummary(tx, u.projectId);
  return { id: u.id };
}

/** Write expired holds back to available (worker every 5 minutes and nightly). */
export async function expireHolds(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const rows = await tx
      .update(units)
      .set({ status: "available", holdUntil: null, holdBy: null, holdNote: null })
      .where(and(eq(units.status, "hold"), isNotNull(units.holdUntil), lt(units.holdUntil, now)))
      .returning({ id: units.id });
    for (const r of rows)
      await record(
        tx,
        { tenantId, userId: null, kind: "system" },
        { action: "unit.hold_expired", entityType: "unit", entityId: r.id },
      );
    return { expired: rows.length };
  });
}

// ---- Price sheets -----------------------------------------------------------------------------------

export const priceSheetInput = z.object({
  name: text(2, 60),
  effectiveFrom: z.iso.date(),
  basis: z.enum(["carpet", "super"]),
  baseRate: requiredMoney,
  floorRise: money.optional(),
  floorRiseFrom: z.coerce.number().int().min(0).max(MAX_TOWER_FLOORS).default(1),
  charges: z
    .array(
      z.object({
        label: text(2, 60),
        kind: z.enum(["per_sqft", "fixed"]),
        amount: requiredMoney,
      }),
    )
    .max(12)
    .default([]),
  gst: percent,
  stampDuty: percent,
});
export type PriceSheetFormInput = z.input<typeof priceSheetInput>;

export function sheetOf(s: typeof priceSheets.$inferSelect): SheetInput {
  return {
    basis: s.basis,
    baseRatePaise: s.baseRatePaise,
    floorRisePaise: s.floorRisePaise,
    floorRiseFrom: s.floorRiseFrom,
    charges: s.charges.map((c) => ({
      label: c.label,
      kind: c.kind,
      amountPaise: BigInt(c.amountPaise),
    })),
    gstBps: s.gstBps,
    stampDutyBps: s.stampDutyBps,
  };
}

export async function savePriceSheet(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  projectId: string,
  sheetId: string | null,
  input: z.infer<typeof priceSheetInput>,
) {
  await getProjectRow(tx, projectId);
  const charges: PriceCharge[] = input.charges.map((c) => ({
    label: c.label,
    kind: c.kind,
    amountPaise: c.amount.toString(),
  }));
  const values = {
    name: input.name,
    effectiveFrom: input.effectiveFrom,
    basis: input.basis,
    baseRatePaise: input.baseRate,
    floorRisePaise: input.floorRise ?? 0n,
    floorRiseFrom: input.floorRiseFrom,
    charges,
    gstBps: input.gst,
    stampDutyBps: input.stampDuty,
  };
  const audit = {
    name: values.name,
    effectiveFrom: values.effectiveFrom,
    basis: values.basis,
    baseRate: values.baseRatePaise.toString(),
    floorRise: values.floorRisePaise.toString(),
    floorRiseFrom: values.floorRiseFrom,
    charges,
    gstBps: values.gstBps,
    stampDutyBps: values.stampDutyBps,
  };
  if (!sheetId) {
    const id = uuidv7();
    const [active] = await tx
      .select({ id: priceSheets.id })
      .from(priceSheets)
      .where(and(eq(priceSheets.projectId, projectId), isNotNull(priceSheets.activatedAt)))
      .limit(1);
    await tx.insert(priceSheets).values({
      id,
      tenantId: ctx.tenantId,
      projectId,
      createdBy: ctx.userId,
      // The first sheet of a project is active straight away.
      activatedAt: active ? null : new Date(),
      ...values,
    });
    await record(tx, actor, {
      action: "price_sheet.create",
      entityType: "project",
      entityId: projectId,
      after: { sheetId: id, ...audit },
    });
    return { id };
  }
  const [before] = await tx
    .select()
    .from(priceSheets)
    .where(and(eq(priceSheets.id, sheetId), eq(priceSheets.projectId, projectId)));
  if (!before) throw new NotFoundError();
  await tx.update(priceSheets).set(values).where(eq(priceSheets.id, sheetId));
  await record(tx, actor, {
    action: "price_sheet.update",
    entityType: "project",
    entityId: projectId,
    ...diff(
      {
        sheetId,
        name: before.name,
        effectiveFrom: before.effectiveFrom,
        basis: before.basis,
        baseRate: before.baseRatePaise.toString(),
        floorRise: before.floorRisePaise.toString(),
        floorRiseFrom: before.floorRiseFrom,
        charges: before.charges,
        gstBps: before.gstBps,
        stampDutyBps: before.stampDutyBps,
      },
      { sheetId, ...audit },
    ),
  });
  return { id: sheetId };
}

export async function activatePriceSheet(tx: Tx, actor: AuditActor, sheetId: string) {
  const [s] = await tx.select().from(priceSheets).where(eq(priceSheets.id, sheetId));
  if (!s) throw new NotFoundError();
  await tx
    .update(priceSheets)
    .set({ activatedAt: null })
    .where(and(eq(priceSheets.projectId, s.projectId), ne(priceSheets.id, s.id)));
  await tx.update(priceSheets).set({ activatedAt: new Date() }).where(eq(priceSheets.id, s.id));
  await record(tx, actor, {
    action: "price_sheet.activate",
    entityType: "project",
    entityId: s.projectId,
    after: { sheetId: s.id, name: s.name },
  });
  return { id: s.id };
}

export async function activeSheet(tx: Tx, projectId: string) {
  const [s] = await tx
    .select()
    .from(priceSheets)
    .where(and(eq(priceSheets.projectId, projectId), isNotNull(priceSheets.activatedAt)))
    .limit(1);
  return s ?? null;
}

/**
 * Reprice the project's unsold units from the active sheet. Booked and sold units keep the price
 * they were sold at. Units without an area for the sheet's basis are skipped.
 */
export async function applyPriceSheet(tx: Tx, actor: AuditActor, projectId: string) {
  const s = await activeSheet(tx, projectId);
  if (!s) throw new ValidationError("Add a price sheet first.");
  const sheet = sheetOf(s);
  const rows = await tx
    .select({
      id: units.id,
      carpetSqft: units.carpetSqft,
      superSqft: units.superSqft,
      floor: units.floor,
      pricePaise: units.pricePaise,
    })
    .from(units)
    .where(
      and(eq(units.projectId, projectId), inArray(units.status, ["available", "hold", "blocked"])),
    );
  let changed = 0;
  let skipped = 0;
  const events: { unitId: string; projectId: string; oldPaise: bigint | null; newPaise: bigint }[] =
    [];
  for (const u of rows) {
    const p = priceUnit(sheet, u);
    if (!p) {
      skipped++;
      continue;
    }
    if (p.agreementPaise === u.pricePaise) continue;
    await tx.update(units).set({ pricePaise: p.agreementPaise }).where(eq(units.id, u.id));
    events.push({ unitId: u.id, projectId, oldPaise: u.pricePaise, newPaise: p.agreementPaise });
    changed++;
  }
  await recordPriceEvents(tx, actor, events, "sheet");
  await refreshProjectSummary(tx, projectId);
  await record(tx, actor, {
    action: "price_sheet.apply",
    entityType: "project",
    entityId: projectId,
    after: { sheetId: s.id, changed, skipped },
  });
  return { changed, skipped };
}

// ---- Media ------------------------------------------------------------------------------------------

export const mediaInput = z.object({
  projectId: z.uuid(),
  kind: z.enum(MEDIA_KINDS),
  title: text(1, 80),
  file: z.instanceof(File),
});

export async function uploadMedia(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.infer<typeof mediaInput>,
) {
  await getProjectRow(tx, input.projectId);
  if (!storageEnabled()) throw new ValidationError("File storage is not set up yet.");
  const f = input.file;
  if (f.size === 0 || f.size > MAX_MEDIA_BYTES)
    throw new ValidationError("Files can be up to 4 MB.", { file: ["Files can be up to 4 MB."] });
  const bytes = new Uint8Array(await f.arrayBuffer());
  const sniffed = sniffType(bytes);
  const declared = baseType(f.type || "");
  const ok =
    sniffed &&
    (MEDIA_TYPES as readonly string[]).includes(sniffed) &&
    (!declared || declared === sniffed) &&
    (input.kind !== "photo" || sniffed.startsWith("image/"));
  if (!ok || !sniffed)
    throw new ValidationError("This file type isn't allowed.", {
      file: [input.kind === "photo" ? "Use JPG, PNG or WEBP." : "Use PDF, JPG, PNG or WEBP."],
    });
  const key = objectKey(ctx.tenantId, "projects");
  await putObject(ctx.tenantId, key, bytes, sniffed);
  const id = uuidv7();
  const [{ n }] = (await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(projectMedia)
    .where(eq(projectMedia.projectId, input.projectId))) as [{ n: number }];
  await tx.insert(projectMedia).values({
    id,
    tenantId: ctx.tenantId,
    projectId: input.projectId,
    kind: input.kind,
    title: input.title,
    contentType: sniffed,
    sizeBytes: f.size,
    storageKey: key,
    position: n,
    uploadedBy: ctx.userId,
  });
  await record(tx, actor, {
    action: "project.media.upload",
    entityType: "project",
    entityId: input.projectId,
    after: { mediaId: id, kind: input.kind, contentType: sniffed, sizeBytes: f.size },
  });
  return { id };
}

export async function removeMedia(tx: Tx, ctx: Subject, actor: AuditActor, mediaId: string) {
  const [m] = await tx.select().from(projectMedia).where(eq(projectMedia.id, mediaId));
  if (!m) throw new NotFoundError();
  await tx.delete(projectMedia).where(eq(projectMedia.id, m.id));
  await record(tx, actor, {
    action: "project.media.remove",
    entityType: "project",
    entityId: m.projectId,
    before: { mediaId: m.id, kind: m.kind, title: m.title },
  });
  // The object goes after the row; a failed delete leaves an orphan, never a dangling row.
  await deleteObject(ctx.tenantId, m.storageKey).catch(() => undefined);
  return { id: m.id };
}

// ---- Bulk upload ------------------------------------------------------------------------------------

export const UNIT_COLUMNS = [
  "tower",
  "unit",
  "floor",
  "bhk",
  "type",
  "carpet",
  "super",
  "facing",
  "price",
  "status",
] as const;
export type UnitColumn = (typeof UNIT_COLUMNS)[number];

const COLUMN_GUESS: [UnitColumn, RegExp][] = [
  ["tower", /tower|wing|block|building/i],
  ["carpet", /carpet|rera\s*area/i],
  ["super", /super|sbu|saleable|built/i],
  ["floor", /floor|level/i],
  ["bhk", /bhk|config|bed/i],
  ["type", /type|category/i],
  ["facing", /fac/i],
  ["price", /price|amount|value|cost|agreement/i],
  ["status", /status|availability/i],
  ["unit", /unit|flat|shop|apartment|^no\.?$|number/i],
];

export function guessColumns(headers: string[]): Partial<Record<UnitColumn, number>> {
  const out: Partial<Record<UnitColumn, number>> = {};
  headers.forEach((h, i) => {
    const hit = COLUMN_GUESS.find(([col, re]) => out[col] === undefined && re.test(h));
    if (hit) out[hit[0]] = i;
  });
  return out;
}

const FACING_WORDS: Record<string, Facing> = {
  e: "east",
  east: "east",
  w: "west",
  west: "west",
  n: "north",
  north: "north",
  s: "south",
  south: "south",
  ne: "north_east",
  northeast: "north_east",
  nw: "north_west",
  northwest: "north_west",
  se: "south_east",
  southeast: "south_east",
  sw: "south_west",
  southwest: "south_west",
};

export type ImportedUnit = {
  tower: string | null;
  unitNumber: string;
  floor: number | null;
  bhk: number | null;
  propertyType: (typeof PROPERTY_TYPES)[number] | null;
  carpetSqft: number | null;
  superSqft: number | null;
  facing: Facing | null;
  pricePaise: bigint | null;
  status: "available" | "blocked" | "sold" | null;
};

/** One spreadsheet row → a unit, or the reason it can't be used. Pure, for tests. */
export function readUnitRow(
  cells: string[],
  cols: Partial<Record<UnitColumn, number>>,
): ImportedUnit | { error: string } {
  const cell = (c: UnitColumn) => (cols[c] === undefined ? "" : (cells[cols[c]] ?? "").trim());
  const unitNumber = cell("unit");
  if (!unitNumber) return { error: "Unit number is missing." };
  if (unitNumber.length > 30) return { error: "Unit number is too long." };
  const int = (v: string, min: number, max: number) => {
    if (!v) return null;
    const m = /-?\d+/.exec(v);
    const n = m ? Number(m[0]) : NaN;
    return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
  };
  const floorText = cell("floor").toLowerCase();
  const floor = /^(g|ground|gf)$/.test(floorText) ? 0 : int(floorText, -5, MAX_TOWER_FLOORS);
  if (floor === undefined) return { error: `Floor "${cell("floor")}" isn't a number.` };
  const bhk = int(cell("bhk"), 1, 10);
  if (bhk === undefined) return { error: `BHK "${cell("bhk")}" isn't 1 to 10.` };
  const area = (v: string) => {
    if (!v) return null;
    const n = Number(v.replace(/[, ]|sq\.?\s*ft|sqft/gi, ""));
    return Number.isFinite(n) && n > 0 && n < 1_000_000 ? Math.round(n * 100) / 100 : undefined;
  };
  const carpetSqft = area(cell("carpet"));
  if (carpetSqft === undefined) return { error: `Carpet area "${cell("carpet")}" isn't a number.` };
  const superSqft = area(cell("super"));
  if (superSqft === undefined) return { error: `Super area "${cell("super")}" isn't a number.` };
  const priceText = cell("price");
  const pricePaise = priceText ? parseINR(priceText) : null;
  if (priceText && pricePaise === null) return { error: `Price "${priceText}" isn't an amount.` };
  const facingText = cell("facing")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  const facing = facingText ? (FACING_WORDS[facingText] ?? undefined) : null;
  if (facing === undefined) return { error: `Facing "${cell("facing")}" isn't a direction.` };
  const typeText = cell("type")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const propertyType = typeText
    ? (PROPERTY_TYPES as readonly string[]).includes(typeText)
      ? (typeText as ImportedUnit["propertyType"])
      : typeText === "flat"
        ? "apartment"
        : undefined
    : null;
  if (propertyType === undefined) return { error: `Type "${cell("type")}" isn't known.` };
  const statusText = cell("status").toLowerCase();
  const status = !statusText
    ? null
    : /avail|open|unsold/.test(statusText)
      ? "available"
      : /block|reserve|not for sale/.test(statusText)
        ? "blocked"
        : /sold|booked/.test(statusText)
          ? "sold"
          : undefined;
  if (status === undefined)
    return { error: `Status "${cell("status")}" isn't available, blocked or sold.` };
  const tower = cell("tower").slice(0, 40) || null;
  return {
    tower,
    unitNumber,
    floor,
    bhk,
    propertyType,
    carpetSqft,
    superSqft,
    facing,
    pricePaise,
    status,
  };
}

export type UnitImportResult = {
  rows: number;
  created: number;
  updated: number;
  towersCreated: string[];
  errors: { row: number; message: string }[];
  committed: boolean;
};

/**
 * Bulk upload: validate every row first; commit only when asked and nothing is wrong, so a file
 * is never half applied. Units are matched by tower + unit number and updated in place; booked
 * and sold units keep their status.
 */
export async function importUnits(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  projectId: string,
  bytes: Uint8Array,
  commit: boolean,
): Promise<UnitImportResult> {
  const project = await getProjectRow(tx, projectId);
  const sheet = await parseSpreadsheet(bytes);
  if (sheet.rows.length > MAX_UNITS_PER_FILE)
    throw new ValidationError(`Up to ${MAX_UNITS_PER_FILE} units per file.`, {
      file: [`Up to ${MAX_UNITS_PER_FILE} units per file.`],
    });
  const cols = guessColumns(sheet.headers);
  if (cols.unit === undefined)
    throw new ValidationError("We couldn't find a Unit column.", {
      file: ["Add a column called Unit (see the template)."],
    });
  const existingTowers = await tx
    .select()
    .from(towers)
    .where(eq(towers.projectId, projectId))
    .orderBy(asc(towers.position));
  const towerByName = new Map(existingTowers.map((t) => [t.name.toLowerCase(), t]));
  const existingUnits = await tx
    .select({
      id: units.id,
      towerId: units.towerId,
      unitNumber: units.unitNumber,
      status: units.status,
      pricePaise: units.pricePaise,
    })
    .from(units)
    .where(eq(units.projectId, projectId));
  const unitKey = (towerId: string | null, n: string) => `${towerId ?? "-"}|${n.toLowerCase()}`;
  const byKey = new Map(existingUnits.map((u) => [unitKey(u.towerId, u.unitNumber), u]));

  const errors: UnitImportResult["errors"] = [];
  const parsed: (ImportedUnit & { row: number })[] = [];
  const seen = new Set<string>();
  sheet.rows.forEach((cells, i) => {
    const row = i + 2;
    const r = readUnitRow(cells, cols);
    if ("error" in r) return void errors.push({ row, message: r.error });
    const key = `${(r.tower ?? "").toLowerCase()}|${r.unitNumber.toLowerCase()}`;
    if (seen.has(key))
      return void errors.push({ row, message: `Unit ${r.unitNumber} appears twice.` });
    seen.add(key);
    parsed.push({ ...r, row });
  });
  const newTowers = [
    ...new Set(
      parsed.filter((r) => r.tower && !towerByName.has(r.tower.toLowerCase())).map((r) => r.tower!),
    ),
  ];
  for (const r of parsed) {
    const t = r.tower ? towerByName.get(r.tower.toLowerCase()) : undefined;
    if (t && r.floor !== null && r.floor > t.totalFloors)
      errors.push({ row: r.row, message: `${t.name} has ${t.totalFloors} floors.` });
  }
  let created = 0;
  let updated = 0;
  for (const r of parsed) {
    const t = r.tower ? towerByName.get(r.tower.toLowerCase()) : null;
    if (t && byKey.has(unitKey(t.id, r.unitNumber))) updated++;
    else if (!r.tower && byKey.has(unitKey(null, r.unitNumber))) updated++;
    else created++;
  }
  const result: UnitImportResult = {
    rows: sheet.rows.length,
    created,
    updated,
    towersCreated: newTowers,
    errors: errors.sort((a, b) => a.row - b.row).slice(0, 50),
    committed: false,
  };
  if (!commit || errors.length) return result;

  for (const name of newTowers) {
    const top = Math.max(
      0,
      ...parsed
        .filter((r) => r.tower?.toLowerCase() === name.toLowerCase())
        .map((r) => r.floor ?? 0),
    );
    const id = uuidv7();
    const row = {
      id,
      tenantId: ctx.tenantId,
      projectId,
      name,
      totalFloors: top,
      position: towerByName.size,
    };
    await tx.insert(towers).values(row);
    towerByName.set(name.toLowerCase(), {
      ...row,
      possessionDate: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
  const createdIds: string[] = [];
  const events: {
    unitId: string;
    projectId: string;
    oldPaise: bigint | null;
    newPaise: bigint | null;
    added?: boolean;
  }[] = [];
  for (const r of parsed) {
    const towerId = r.tower ? towerByName.get(r.tower.toLowerCase())!.id : null;
    const prev = byKey.get(unitKey(towerId, r.unitNumber));
    const values = {
      floor: r.floor,
      bhk: r.bhk,
      carpetSqft: r.carpetSqft,
      superSqft: r.superSqft,
      facing: r.facing,
      pricePaise: r.pricePaise,
      ...(r.propertyType ? { propertyType: r.propertyType } : {}),
    };
    if (prev) {
      const keepStatus =
        prev.status === "booked" || prev.status === "sold" || prev.status === "hold";
      await tx
        .update(units)
        .set({ ...values, ...(r.status && !keepStatus ? { status: r.status } : {}) })
        .where(eq(units.id, prev.id));
      events.push({
        unitId: prev.id,
        projectId,
        oldPaise: prev.pricePaise,
        newPaise: r.pricePaise,
      });
    } else {
      const id = uuidv7();
      createdIds.push(id);
      events.push({ unitId: id, projectId, oldPaise: null, newPaise: r.pricePaise, added: true });
      await tx.insert(units).values({
        id,
        tenantId: ctx.tenantId,
        listingKind: "primary",
        projectId,
        towerId,
        unitNumber: r.unitNumber,
        propertyType: r.propertyType ?? project.propertyType,
        status: r.status ?? "available",
        createdBy: ctx.userId,
        ...values,
      });
    }
  }
  await recordPriceEvents(tx, actor, events, "import");
  await refreshProjectSummary(tx, projectId);
  await record(tx, actor, {
    action: "unit.import",
    entityType: "project",
    entityId: projectId,
    after: { rows: result.rows, created, updated, towersCreated: newTowers, createdIds },
  });
  return { ...result, committed: true };
}

/** The bulk-upload template, as CSV (Excel opens it). */
export function unitTemplateCsv(): string {
  return [
    "Tower,Unit,Floor,BHK,Type,Carpet sq ft,Super sq ft,Facing,Price,Status",
    "A,A-101,1,2,Apartment,780,1090,East,48 L,Available",
    "A,A-102,1,3,Apartment,1050,1470,North East,62 L,Available",
    "B,B-1201,12,3,Apartment,1050,1470,West,66.5 L,Blocked",
  ].join("\r\n");
}
