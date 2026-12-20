import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  developers,
  mandates,
  priceSheets,
  tenantSettings,
  tenants,
  projectMedia,
  projects,
  towers,
  units,
  users,
} from "@/server/db/schema";
import { effectiveStatus, getProjectRow } from "@/server/domain/inventory";
import { defineQuery } from "@/server/ops/define";
import { NotFoundError } from "@/server/ops/errors";
import { can, canSeeOwners } from "@/server/policy";
import { storageEnabled } from "@/server/storage";
import { istDateKey } from "@/lib/format";
import { UNIT_STATUSES } from "@/lib/inventory-options";

async function nameMap(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

const unitColumns = {
  id: units.id,
  listingKind: units.listingKind,
  projectId: units.projectId,
  towerId: units.towerId,
  unitNumber: units.unitNumber,
  floor: units.floor,
  bhk: units.bhk,
  propertyType: units.propertyType,
  carpetSqft: units.carpetSqft,
  superSqft: units.superSqft,
  facing: units.facing,
  pricePaise: units.pricePaise,
  status: effectiveStatus,
  holdUntil: units.holdUntil,
  holdBy: units.holdBy,
  holdNote: units.holdNote,
  society: units.society,
  locality: units.locality,
  city: units.city,
  ageYears: units.ageYears,
  parkings: units.parkings,
  notes: units.notes,
  rentPaise: units.rentPaise,
  depositPaise: units.depositPaise,
  maintenancePaise: units.maintenancePaise,
  furnishing: units.furnishing,
  availableFrom: units.availableFrom,
  ownerId: units.ownerId,
};

/** Unit counts by status for each project, honouring expired holds. */
async function unitCounts(tx: Tx, projectIds: string[]) {
  const out = new Map<string, Record<string, number>>();
  if (!projectIds.length) return out;
  const rows = await tx
    .select({ projectId: units.projectId, status: effectiveStatus, n: sql<number>`count(*)::int` })
    .from(units)
    .where(inArray(units.projectId, projectIds))
    .groupBy(units.projectId, effectiveStatus);
  for (const r of rows) {
    if (!r.projectId) continue;
    const m = out.get(r.projectId) ?? {};
    m[r.status] = r.n;
    out.set(r.projectId, m);
  }
  return out;
}

// ---- Project detail --------------------------------------------------------------------------------

export const projectDetail = defineQuery({
  name: "inventory.project",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.projectId }),
  handler: async ({ tx, ctx, input }) => {
    const p = await getProjectRow(tx, input.id);
    const [dev] = p.developerId
      ? await tx.select().from(developers).where(eq(developers.id, p.developerId))
      : [];
    const towerRows = await tx
      .select()
      .from(towers)
      .where(eq(towers.projectId, p.id))
      .orderBy(asc(towers.position), asc(towers.name));
    const unitRows = await tx
      .select(unitColumns)
      .from(units)
      .where(eq(units.projectId, p.id))
      .orderBy(asc(units.floor), asc(units.unitNumber));
    const sheets = await tx
      .select()
      .from(priceSheets)
      .where(eq(priceSheets.projectId, p.id))
      .orderBy(desc(priceSheets.effectiveFrom), desc(priceSheets.createdAt));
    const media = await tx
      .select({
        id: projectMedia.id,
        kind: projectMedia.kind,
        title: projectMedia.title,
        contentType: projectMedia.contentType,
        sizeBytes: projectMedia.sizeBytes,
      })
      .from(projectMedia)
      .where(eq(projectMedia.projectId, p.id))
      .orderBy(asc(projectMedia.position));
    const manage = can(ctx, "inventory.manage");
    const names = await nameMap(tx, [
      ...new Set(unitRows.map((u) => u.holdBy).filter((x): x is string => Boolean(x))),
    ]);
    const devs = manage
      ? await tx
          .select({ id: developers.id, name: developers.name })
          .from(developers)
          .orderBy(asc(developers.name))
      : [];
    const counts: Record<string, number> = {};
    for (const u of unitRows) counts[u.status] = (counts[u.status] ?? 0) + 1;
    // M15: the running (or next) developer mandate, for users who may see mandates.
    const today = istDateKey(new Date());
    const [mandate] = can(ctx, "mandate.read")
      ? await tx
          .select({
            id: mandates.id,
            kind: mandates.kind,
            endsOn: mandates.endsOn,
            developerName: developers.name,
          })
          .from(mandates)
          .innerJoin(developers, eq(developers.id, mandates.developerId))
          .where(and(eq(mandates.projectId, p.id), gte(mandates.endsOn, today)))
          .orderBy(asc(mandates.startsOn))
          .limit(1)
      : [];
    return {
      mandate: mandate ?? null,
      project: {
        id: p.id,
        name: p.name,
        developerId: p.developerId,
        developerName: dev?.name ?? null,
        locality: p.locality,
        city: p.city,
        address: p.address,
        reraNumber: p.reraNumber,
        status: p.status,
        propertyType: p.propertyType,
        bhkOptions: p.bhkOptions,
        minPricePaise: p.minPricePaise,
        maxPricePaise: p.maxPricePaise,
        possessionDate: p.possessionDate,
        description: p.description,
        amenities: p.amenities,
        lat: p.lat,
        lng: p.lng,
        archived: p.archivedAt !== null,
      },
      towers: towerRows.map((t) => ({
        id: t.id,
        name: t.name,
        totalFloors: t.totalFloors,
        possessionDate: t.possessionDate,
      })),
      units: unitRows.map((u) => ({
        ...u,
        holdByName: u.holdBy ? (names.get(u.holdBy) ?? null) : null,
        mine: u.holdBy === ctx.userId,
      })),
      counts,
      sheets: sheets.map((s) => ({
        id: s.id,
        name: s.name,
        effectiveFrom: s.effectiveFrom,
        basis: s.basis,
        baseRatePaise: s.baseRatePaise,
        floorRisePaise: s.floorRisePaise,
        floorRiseFrom: s.floorRiseFrom,
        charges: s.charges,
        gstBps: s.gstBps,
        stampDutyBps: s.stampDutyBps,
        active: s.activatedAt !== null,
      })),
      media,
      developers: devs,
      storage: storageEnabled(),
      can: {
        manage,
        hold: can(ctx, "inventory.hold"),
        book: can(ctx, "booking.manage"),
        share: can(ctx, "lead.update"),
        fit: can(ctx, "lead.read"),
      },
    };
  },
});

// ---- Projects list ---------------------------------------------------------------------------------

export const projectList = defineQuery({
  name: "inventory.projects",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ archived: z.boolean().default(false) }),
  probe: () => ({}),
  handler: async ({ tx, ctx, input }) => {
    const rows = await tx
      .select({
        id: projects.id,
        name: projects.name,
        locality: projects.locality,
        city: projects.city,
        reraNumber: projects.reraNumber,
        status: projects.status,
        propertyType: projects.propertyType,
        bhkOptions: projects.bhkOptions,
        minPricePaise: projects.minPricePaise,
        maxPricePaise: projects.maxPricePaise,
        possessionDate: projects.possessionDate,
        developerName: developers.name,
      })
      .from(projects)
      .leftJoin(developers, eq(developers.id, projects.developerId))
      .where(input.archived ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt))
      .orderBy(projects.locality, projects.name);
    const counts = await unitCounts(
      tx,
      rows.map((r) => r.id),
    );
    return {
      projects: rows.map((r) => {
        const c = counts.get(r.id) ?? {};
        const total = Object.values(c).reduce((s, n) => s + n, 0);
        return { ...r, units: { total, available: c.available ?? 0 } };
      }),
      can: { manage: can(ctx, "inventory.manage") },
    };
  },
});

// ---- All units (primary and resale) ------------------------------------------------------------

const UNIT_PAGE = 50;

export const unitList = defineQuery({
  name: "inventory.units",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({
    kind: z.enum(["all", "primary", "resale", "rental"]).default("all"),
    status: z.enum(UNIT_STATUSES).optional(),
    bhk: z.coerce.number().int().min(1).max(10).optional(),
    projectId: z.uuid().optional(),
    q: z.string().trim().max(60).optional(),
    page: z.coerce.number().int().min(1).max(500).default(1),
  }),
  probe: (b) => [{}, { projectId: b.projectId }],
  handler: async ({ tx, ctx, input }) => {
    const where: SQL[] = [];
    if (input.kind !== "all") where.push(eq(units.listingKind, input.kind));
    if (input.status) where.push(sql`${effectiveStatus} = ${input.status}`);
    if (input.bhk) where.push(eq(units.bhk, input.bhk));
    if (input.projectId) where.push(eq(units.projectId, input.projectId));
    if (input.q) {
      const like = `%${input.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      where.push(
        or(
          ilike(units.unitNumber, like),
          ilike(units.society, like),
          ilike(units.locality, like),
          ilike(projects.name, like),
          ilike(projects.locality, like),
        )!,
      );
    }
    const rows = await tx
      .select({
        ...unitColumns,
        projectName: projects.name,
        projectLocality: projects.locality,
        towerName: towers.name,
      })
      .from(units)
      .leftJoin(projects, eq(projects.id, units.projectId))
      .leftJoin(towers, eq(towers.id, units.towerId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(asc(projects.name), asc(towers.name), asc(units.floor), asc(units.unitNumber))
      .limit(UNIT_PAGE + 1)
      .offset((input.page - 1) * UNIT_PAGE);
    const projectOptions = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(isNull(projects.archivedAt))
      .orderBy(asc(projects.name));
    const page = rows.slice(0, UNIT_PAGE);
    const names = await nameMap(tx, [
      ...new Set(page.map((u) => u.holdBy).filter((x): x is string => Boolean(x))),
    ]);
    return {
      units: page.map((u) => ({
        ...u,
        holdByName: u.holdBy ? (names.get(u.holdBy) ?? null) : null,
        mine: u.holdBy === ctx.userId,
      })),
      hasMore: rows.length > UNIT_PAGE,
      page: input.page,
      projects: projectOptions,
      can: {
        manage: can(ctx, "inventory.manage"),
        hold: can(ctx, "inventory.hold"),
        owners: canSeeOwners(ctx),
      },
    };
  },
});

// ---- Developers --------------------------------------------------------------------------------

export const developerList = defineQuery({
  name: "inventory.developers",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const rows = await tx
      .select({
        id: developers.id,
        name: developers.name,
        gstin: developers.gstin,
        website: developers.website,
        projects: sql<number>`(select count(*)::int from ${projects} p where p.developer_id = ${developers.id})`,
      })
      .from(developers)
      .orderBy(asc(developers.name));
    return { developers: rows, can: { manage: can(ctx, "inventory.manage") } };
  },
});

// ---- Availability chart (M13) ------------------------------------------------------------------

/** One tower, floor by floor, for the printable availability chart. Not found outside the firm. */
export async function towerChart(tx: Tx, towerId: string) {
  const [tower] = await tx
    .select({
      id: towers.id,
      name: towers.name,
      totalFloors: towers.totalFloors,
      projectName: projects.name,
      locality: projects.locality,
      city: projects.city,
      rera: projects.reraNumber,
    })
    .from(towers)
    .innerJoin(projects, eq(projects.id, towers.projectId))
    .where(eq(towers.id, towerId));
  if (!tower) throw new NotFoundError();
  const rows = await tx
    .select({
      unitNumber: units.unitNumber,
      floor: units.floor,
      bhk: units.bhk,
      status: effectiveStatus,
      pricePaise: units.pricePaise,
      carpetSqft: units.carpetSqft,
    })
    .from(units)
    .where(eq(units.towerId, tower.id))
    .orderBy(asc(units.floor), asc(units.unitNumber));
  const [firm] = await tx
    .select({ name: tenants.name, legalName: tenantSettings.legalName })
    .from(tenants)
    .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
    .limit(1);
  return {
    tower,
    units: rows,
    firm: firm?.legalName || firm?.name || "",
  };
}
export type TowerChart = Awaited<ReturnType<typeof towerChart>>;

export type ProjectDetail = Awaited<ReturnType<typeof projectDetail.run>>;
export type ProjectListData = Awaited<ReturnType<typeof projectList.run>>;
export type UnitListData = Awaited<ReturnType<typeof unitList.run>>;
export type DeveloperListData = Awaited<ReturnType<typeof developerList.run>>;
