import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  contacts,
  leadProjects,
  leads,
  pipelineStages,
  priceSheets,
  projectMedia,
  projects,
  shareLinks,
  tenants,
  towers,
  units,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import { addActivity, getVisibleLead, leadVisible } from "./leads";
import { effectiveStatus, sheetOf } from "./inventory";
import { queueMessage } from "./followups";
import { istDateKey } from "@/lib/format";
import {
  BUDGET_STRETCH,
  hasCriteria,
  MAX_SHARE_UNITS,
  MIN_MATCH_SCORE,
  scoreMatch,
  SHARE_DAYS,
  type MatchCriteria,
  type MatchReason,
  type MatchUnit,
} from "@/lib/matching";
import { mapLink } from "@/lib/geo";
import { priceUnit } from "@/lib/pricing";
import { uuidv7 } from "@/lib/uuid";
import { freeText, noAadhaar } from "@/lib/validation";
import type { PossessionTimeline } from "@/lib/lead-options";

type Subject = PolicySubject & { tenantId: string };

const MAX_CANDIDATES = 600;
const MAX_RESULTS = 24;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---- Candidate rows ------------------------------------------------------------------------------

/** Units that can still be sold: available (or an expired hold), in a live project or resale. */
const sellable = and(
  sql`${effectiveStatus} = 'available'`,
  or(isNull(units.projectId), isNull(projects.archivedAt)),
);

const unitColumns = {
  id: units.id,
  unitNumber: units.unitNumber,
  listingKind: units.listingKind,
  projectId: units.projectId,
  projectName: projects.name,
  towerName: towers.name,
  society: units.society,
  locality: sql<string | null>`coalesce(${units.locality}, ${projects.locality})`,
  city: sql<string | null>`coalesce(${units.city}, ${projects.city})`,
  floor: units.floor,
  bhk: units.bhk,
  propertyType: units.propertyType,
  carpetSqft: units.carpetSqft,
  superSqft: units.superSqft,
  facing: units.facing,
  pricePaise: units.pricePaise,
  rentPaise: units.rentPaise,
  depositPaise: units.depositPaise,
  furnishing: units.furnishing,
  availableFrom: units.availableFrom,
  /** M36: lets win-back say which matches are new since the lead was lost. */
  createdAt: units.createdAt,
  projectStatus: projects.status,
  possessionDate: sql<
    string | null
  >`coalesce(${towers.possessionDate}, ${projects.possessionDate})`,
};
type UnitRow = {
  id: string;
  createdAt: Date;
  unitNumber: string;
  listingKind: "primary" | "resale" | "rental";
  projectId: string | null;
  projectName: string | null;
  towerName: string | null;
  society: string | null;
  locality: string | null;
  city: string | null;
  floor: number | null;
  bhk: number | null;
  propertyType: string;
  carpetSqft: number | null;
  superSqft: number | null;
  facing: string | null;
  pricePaise: bigint | null;
  rentPaise: bigint | null;
  depositPaise: bigint | null;
  furnishing: string | null;
  availableFrom: string | null;
  projectStatus: string | null;
  possessionDate: string | null;
};

/**
 * What the scorer compares. A rental (M11) is matched on its monthly rent against a rent lead's
 * budget, and on the date it is free against their move-in timeline; the scoring rules are shared.
 */
function toMatchUnit(u: UnitRow, today: string): MatchUnit {
  if (u.listingKind === "rental") {
    const free = u.availableFrom && u.availableFrom > today ? u.availableFrom : null;
    return {
      pricePaise: u.rentPaise,
      bhk: u.bhk,
      propertyType: u.propertyType,
      locality: u.locality,
      projectId: u.projectId,
      ready: free === null,
      possessionDate: free,
    };
  }
  const possession = u.possessionDate;
  return {
    pricePaise: u.pricePaise,
    bhk: u.bhk,
    propertyType: u.propertyType,
    locality: u.locality,
    projectId: u.projectId,
    ready:
      u.listingKind === "resale" ||
      u.projectStatus === "ready_to_move" ||
      (possession !== null && possession <= today),
    possessionDate: possession,
  };
}

async function criteriaOf(tx: Tx, lead: typeof leads.$inferSelect): Promise<MatchCriteria> {
  const interested = await tx
    .select({ projectId: leadProjects.projectId })
    .from(leadProjects)
    .where(eq(leadProjects.leadId, lead.id));
  return {
    budgetMinPaise: lead.budgetMinPaise,
    budgetMaxPaise: lead.budgetMaxPaise,
    bhk: lead.bhk,
    propertyTypes: lead.propertyTypes,
    localities: lead.localities,
    possessionTimeline: (lead.possessionTimeline as PossessionTimeline | null) ?? null,
    projectIds: interested.map((r) => r.projectId),
  };
}

/** bigint × stretch, rounded up, for the SQL prefilter. */
const stretched = (p: bigint) => (p * BigInt(Math.round(BUDGET_STRETCH * 100)) + 99n) / 100n;

// ---- Lead → units --------------------------------------------------------------------------------

export type UnitMatch = UnitRow & { score: number; reasons: MatchReason[]; sharedAt: Date | null };

export async function matchesForLead(tx: Tx, ctx: Subject, leadId: string, now = new Date()) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const criteria = await criteriaOf(tx, lead);
  const empty = { criteria, needsCriteria: false, rental: false, units: [] as UnitMatch[] };
  const rental = lead.purpose === "rent";
  if (!can(ctx, "inventory.read")) return { ...empty, rental };
  if (!hasCriteria(criteria)) return { ...empty, rental, needsCriteria: true };

  // Tenants see rental homes (budget = monthly rent); buyers and investors see homes for sale.
  const amount = rental ? units.rentPaise : units.pricePaise;
  const filters = [
    sellable,
    rental ? eq(units.listingKind, "rental") : inArray(units.listingKind, ["primary", "resale"]),
  ];
  if (criteria.budgetMaxPaise !== null)
    filters.push(or(isNull(amount), sql`${amount} <= ${stretched(criteria.budgetMaxPaise)}`)!);
  if (criteria.bhk.length) {
    const lo = Math.min(...criteria.bhk) - 1;
    const hi = Math.max(...criteria.bhk) + 1;
    filters.push(or(isNull(units.bhk), sql`${units.bhk} between ${lo} and ${hi}`)!);
  }
  const rows = await tx
    .select(unitColumns)
    .from(units)
    .leftJoin(projects, eq(projects.id, units.projectId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(and(...filters))
    .orderBy(asc(amount))
    .limit(MAX_CANDIDATES);

  const today = istDateKey(now);
  const shared = await sharedUnits(tx, lead.id);
  const scored = rows
    .map((u) => ({ ...u, ...scoreMatch(criteria, toMatchUnit(u, today), today) }))
    .filter((u) => u.score >= MIN_MATCH_SCORE)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(
          ((rental ? a.rentPaise : a.pricePaise) ?? 0n) -
            ((rental ? b.rentPaise : b.pricePaise) ?? 0n),
        ) ||
        a.unitNumber.localeCompare(b.unitNumber),
    );
  // Variety: at most 6 units per project, so one big project does not fill the list.
  const perProject = new Map<string, number>();
  const picked: UnitMatch[] = [];
  for (const u of scored) {
    const key = u.projectId ?? `resale:${u.id}`;
    const n = perProject.get(key) ?? 0;
    if (n >= 6) continue;
    perProject.set(key, n + 1);
    picked.push({ ...u, sharedAt: shared.get(u.id) ?? null });
    if (picked.length >= MAX_RESULTS) break;
  }
  return { ...empty, rental, units: picked };
}

// ---- Lead → one project's tower map (M13) -------------------------------------------------------

export type MapFit = { id: string; score: number; reasons: MatchReason[] };

/**
 * Scores every free unit of one project for a lead, for the tower map's "Fit a lead" overlay.
 * The lead must be in the caller's scope (not found otherwise); only the lead's name leaves the
 * server, never their phone or email.
 */
export async function fitForProject(
  tx: Tx,
  ctx: Subject,
  projectId: string,
  leadId: string,
  now = new Date(),
) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) throw new NotFoundError();
  const [contact] = await tx
    .select({ name: contacts.name })
    .from(contacts)
    .where(eq(contacts.id, lead.contactId));
  const criteria = await criteriaOf(tx, lead);
  const rental = lead.purpose === "rent";
  const base = {
    lead: { id: lead.id, name: contact?.name ?? "—", rental },
    needsCriteria: !hasCriteria(criteria),
    fits: [] as MapFit[],
    sharedIds: [] as string[],
  };
  if (base.needsCriteria) return base;
  const rows = await tx
    .select(unitColumns)
    .from(units)
    .leftJoin(projects, eq(projects.id, units.projectId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(
      and(
        eq(units.projectId, project.id),
        sellable,
        rental
          ? eq(units.listingKind, "rental")
          : inArray(units.listingKind, ["primary", "resale"]),
      ),
    )
    .limit(MAX_CANDIDATES);
  const today = istDateKey(now);
  const fits = rows
    .map((u) => ({ id: u.id, ...scoreMatch(criteria, toMatchUnit(u, today), today) }))
    .filter((u) => u.score >= MIN_MATCH_SCORE)
    .sort((a, b) => b.score - a.score);
  const ids = new Set(rows.map((r) => r.id));
  const shared = await sharedUnits(tx, lead.id);
  return { ...base, fits, sharedIds: [...shared.keys()].filter((id) => ids.has(id)) };
}

async function sharedUnits(tx: Tx, leadId: string) {
  const links = await tx
    .select({ unitIds: shareLinks.unitIds, createdAt: shareLinks.createdAt })
    .from(shareLinks)
    .where(eq(shareLinks.leadId, leadId))
    .orderBy(asc(shareLinks.createdAt));
  const m = new Map<string, Date>();
  for (const l of links) for (const id of l.unitIds) m.set(id, l.createdAt);
  return m;
}

// ---- Unit → leads --------------------------------------------------------------------------------

export type LeadMatch = {
  id: string;
  name: string;
  ownerName: string | null;
  stageName: string;
  stageTone: string;
  budgetMinPaise: bigint | null;
  budgetMaxPaise: bigint | null;
  bhk: number[];
  score: number;
  reasons: MatchReason[];
};

export async function matchesForUnit(tx: Tx, ctx: Subject, unitId: string, now = new Date()) {
  const [u] = await tx
    .select({ ...unitColumns, ownerId: units.ownerId, status: effectiveStatus })
    .from(units)
    .leftJoin(projects, eq(projects.id, units.projectId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(eq(units.id, unitId))
    .limit(1);
  if (!u) throw new NotFoundError();
  if (!can(ctx, "lead.read")) return { unit: u, leads: [] as LeadMatch[] };

  // A rental home is for people looking to rent; a home for sale is for buyers and investors.
  const rental = u.listingKind === "rental";
  const amount = rental ? u.rentPaise : u.pricePaise;
  const filters = [
    leadVisible(ctx),
    isNull(leads.closedAt),
    rental ? eq(leads.purpose, "rent") : inArray(leads.purpose, ["buy", "invest"]),
    eq(pipelineStages.category, "open"),
  ];
  if (amount !== null)
    filters.push(
      sql`(${leads.budgetMaxPaise} is null or ${leads.budgetMaxPaise} * ${Math.round(
        BUDGET_STRETCH * 100,
      )} >= ${amount}::bigint * 100)`,
    );
  if (u.bhk !== null)
    filters.push(
      sql`(cardinality(${leads.bhk}) = 0 or ${u.bhk} = any(${leads.bhk}) or ${u.bhk - 1} = any(${leads.bhk}) or ${u.bhk + 1} = any(${leads.bhk}))`,
    );
  const rows = await tx
    .select({
      lead: leads,
      name: contacts.name,
      ownerName: users.name,
      stageName: pipelineStages.name,
      stageTone: pipelineStages.tone,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .leftJoin(users, eq(users.id, leads.ownerId))
    .where(and(...filters))
    .orderBy(desc(leads.lastActivityAt))
    .limit(MAX_CANDIDATES);

  const interest = rows.length
    ? await tx
        .select({ leadId: leadProjects.leadId, projectId: leadProjects.projectId })
        .from(leadProjects)
        .where(
          inArray(
            leadProjects.leadId,
            rows.map((r) => r.lead.id),
          ),
        )
    : [];
  const byLead = new Map<string, string[]>();
  for (const i of interest) byLead.set(i.leadId, [...(byLead.get(i.leadId) ?? []), i.projectId]);

  const today = istDateKey(now);
  const mu = toMatchUnit(u, today);
  const out: LeadMatch[] = [];
  for (const r of rows) {
    const criteria: MatchCriteria = {
      budgetMinPaise: r.lead.budgetMinPaise,
      budgetMaxPaise: r.lead.budgetMaxPaise,
      bhk: r.lead.bhk,
      propertyTypes: r.lead.propertyTypes,
      localities: r.lead.localities,
      possessionTimeline: (r.lead.possessionTimeline as PossessionTimeline | null) ?? null,
      projectIds: byLead.get(r.lead.id) ?? [],
    };
    if (!hasCriteria(criteria)) continue;
    const s = scoreMatch(criteria, mu, today);
    if (s.score < MIN_MATCH_SCORE) continue;
    out.push({
      id: r.lead.id,
      name: r.name,
      ownerName: r.ownerName,
      stageName: r.stageName,
      stageTone: r.stageTone,
      budgetMinPaise: r.lead.budgetMinPaise,
      budgetMaxPaise: r.lead.budgetMaxPaise,
      bhk: r.lead.bhk,
      ...s,
    });
  }
  out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { unit: u, leads: out.slice(0, 20) };
}

// ---- Share links ---------------------------------------------------------------------------------

export function newShareToken(tenantId: string) {
  return `${tenantId}.${randomBytes(18).toString("base64url")}`;
}

export function shareTokenTenant(token: string): string | null {
  const [tenant, secret, ...rest] = token.split(".");
  if (rest.length || !tenant || !secret || !UUID.test(tenant) || !/^[\w-]{20,40}$/.test(secret))
    return null;
  return tenant;
}

const shareHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `share:${token}`);

export const shareUrl = (appUrl: string, token: string) =>
  new URL(`/s/${token}`, appUrl).toString();

export const createShareInput = z.object({
  leadId: z.uuid(),
  unitIds: z.array(z.uuid()).min(1).max(MAX_SHARE_UNITS),
  days: z.coerce
    .number()
    .int()
    .refine((d) => (SHARE_DAYS as readonly number[]).includes(d), "Pick how long the link works.")
    .default(7),
  note: freeText(300).pipe(noAadhaar).nullable().default(null),
  /** Optional: also send the link from the firm's WhatsApp with this template. */
  templateId: z.uuid().nullable().default(null),
});

export async function createShare(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof createShareInput>,
  appUrl: string,
  now = new Date(),
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  const ids = [...new Set(input.unitIds)];
  const found = await tx
    .select({ id: units.id })
    .from(units)
    .leftJoin(projects, eq(projects.id, units.projectId))
    .where(and(inArray(units.id, ids), sellable));
  if (found.length !== ids.length)
    throw new ValidationError(
      "Some of these units are no longer available. Refresh and pick again.",
    );

  const token = newShareToken(ctx.tenantId);
  const id = uuidv7();
  const expiresAt = new Date(now.getTime() + input.days * 86_400_000);
  await tx.insert(shareLinks).values({
    id,
    tenantId: ctx.tenantId,
    leadId: lead.id,
    unitIds: ids,
    note: input.note,
    tokenHash: shareHash(ctx.tenantId, token),
    expiresAt,
    createdBy: ctx.userId,
  });
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "shared", {
    shareId: id,
    count: ids.length,
  });
  await record(tx, actor, {
    action: "share.create",
    entityType: "share_link",
    entityId: id,
    after: { leadId: lead.id, units: ids.length, days: input.days },
  });
  const url = shareUrl(appUrl, token);
  let messageId: string | null = null;
  if (input.templateId) {
    messageId = (
      await queueMessage(
        tx,
        ctx,
        actor,
        { leadId: lead.id, templateId: input.templateId, visitId: null, custom: [] },
        { shareUrl: url },
      )
    ).id;
  }
  return { id, url, expiresAt, messageId };
}

export async function revokeShare(tx: Tx, ctx: Subject, actor: AuditActor, shareId: string) {
  const [s] = await tx.select().from(shareLinks).where(eq(shareLinks.id, shareId)).limit(1);
  if (!s) throw new NotFoundError();
  await getVisibleLead(tx, ctx, s.leadId);
  if (s.revokedAt) return { ok: true };
  await tx.update(shareLinks).set({ revokedAt: new Date() }).where(eq(shareLinks.id, s.id));
  await record(tx, actor, {
    action: "share.revoke",
    entityType: "share_link",
    entityId: s.id,
    before: { revoked: false },
    after: { revoked: true },
  });
  return { ok: true };
}

export async function listShares(tx: Tx, ctx: Subject, leadId: string) {
  await getVisibleLead(tx, ctx, leadId);
  return tx
    .select({
      id: shareLinks.id,
      units: sql<number>`cardinality(${shareLinks.unitIds})`,
      note: shareLinks.note,
      expiresAt: shareLinks.expiresAt,
      revokedAt: shareLinks.revokedAt,
      viewCount: shareLinks.viewCount,
      lastViewedAt: shareLinks.lastViewedAt,
      state: sql<
        "active" | "expired" | "revoked"
      >`case when ${shareLinks.revokedAt} is not null then 'revoked' when ${shareLinks.expiresAt} <= now() then 'expired' else 'active' end`,
      createdAt: shareLinks.createdAt,
      createdByName: users.name,
    })
    .from(shareLinks)
    .leftJoin(users, eq(users.id, shareLinks.createdBy))
    .where(eq(shareLinks.leadId, leadId))
    .orderBy(desc(shareLinks.createdAt))
    .limit(20);
}

// ---- Public share page ---------------------------------------------------------------------------

export type SharedUnit = {
  id: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
  reraNumber: string | null;
  locality: string | null;
  city: string | null;
  towerName: string | null;
  unitNumber: string;
  floor: number | null;
  bhk: number | null;
  propertyType: string;
  carpetSqft: number | null;
  superSqft: number | null;
  facing: string | null;
  listingKind: "primary" | "resale" | "rental";
  pricePaise: bigint | null;
  allInPaise: bigint | null;
  rentPaise: bigint | null;
  depositPaise: bigint | null;
  furnishing: string | null;
  availableFrom: string | null;
  possessionDate: string | null;
  ready: boolean;
  available: boolean;
  amenities: string[];
  mapUrl: string | null;
  photoId: string | null;
};

export type SharePage = {
  firmName: string;
  agentName: string | null;
  note: string | null;
  expiresAt: Date;
  units: SharedUnit[];
};

async function liveShare(tx: Tx, tenantId: string, token: string, now: Date) {
  const [s] = await tx
    .select()
    .from(shareLinks)
    .where(
      and(
        eq(shareLinks.tokenHash, shareHash(tenantId, token)),
        isNull(shareLinks.revokedAt),
        gt(shareLinks.expiresAt, now),
      ),
    )
    .limit(1);
  return s ?? null;
}

/**
 * Load a public share page. The tenant comes only from the token, checked against its blind index
 * inside that tenant under RLS. No buyer details are returned. Counts the view and audits it.
 */
export async function openSharePage(
  token: string,
  meta: { ip: string | null; userAgent: string | null; requestId: string | null },
  now = new Date(),
): Promise<SharePage | null> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const s = await liveShare(tx, tenantId, token, now);
    if (!s) return null;
    await tx
      .update(shareLinks)
      .set({ viewCount: sql`${shareLinks.viewCount} + 1`, lastViewedAt: now })
      .where(eq(shareLinks.id, s.id));
    await record(
      tx,
      { tenantId, userId: null, kind: "system", ...meta },
      { action: "share.view", entityType: "share_link", entityId: s.id },
    );
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    const [agent] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, s.createdBy))
      .limit(1);
    const rows = await tx
      .select({
        ...unitColumns,
        status: effectiveStatus,
        reraNumber: projects.reraNumber,
        amenities: projects.amenities,
        lat: projects.lat,
        lng: projects.lng,
      })
      .from(units)
      .leftJoin(projects, eq(projects.id, units.projectId))
      .leftJoin(towers, eq(towers.id, units.towerId))
      .where(inArray(units.id, s.unitIds));
    const projectIds = [...new Set(rows.map((r) => r.projectId).filter((p): p is string => !!p))];
    const sheets = projectIds.length
      ? await tx
          .select()
          .from(priceSheets)
          .where(
            and(
              inArray(priceSheets.projectId, projectIds),
              sql`${priceSheets.activatedAt} is not null`,
            ),
          )
          .orderBy(desc(priceSheets.activatedAt))
      : [];
    const photos = projectIds.length
      ? await tx
          .select({ id: projectMedia.id, projectId: projectMedia.projectId })
          .from(projectMedia)
          .where(and(inArray(projectMedia.projectId, projectIds), eq(projectMedia.kind, "photo")))
          .orderBy(asc(projectMedia.position), asc(projectMedia.createdAt))
      : [];
    const today = istDateKey(now);
    const order = new Map(s.unitIds.map((id, i) => [id, i]));
    const list = rows
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
      .map((r): SharedUnit => {
        const sheet = sheets.find((x) => x.projectId === r.projectId);
        const priced =
          sheet && r.listingKind === "primary"
            ? priceUnit(sheetOf(sheet), {
                carpetSqft: r.carpetSqft,
                superSqft: r.superSqft,
                floor: r.floor,
              })
            : null;
        const mu = toMatchUnit(r, today);
        return {
          id: r.id,
          title: r.projectName ?? r.society ?? r.unitNumber,
          projectId: r.projectId,
          projectName: r.projectName,
          reraNumber: r.reraNumber,
          locality: r.locality,
          city: r.city,
          towerName: r.towerName,
          unitNumber: r.unitNumber,
          floor: r.floor,
          bhk: r.bhk,
          propertyType: r.propertyType,
          carpetSqft: r.carpetSqft,
          superSqft: r.superSqft,
          facing: r.facing,
          listingKind: r.listingKind,
          pricePaise: r.listingKind === "rental" ? null : r.pricePaise,
          allInPaise: priced?.totalPaise ?? null,
          rentPaise: r.listingKind === "rental" ? r.rentPaise : null,
          depositPaise: r.listingKind === "rental" ? r.depositPaise : null,
          furnishing: r.listingKind === "rental" ? r.furnishing : null,
          availableFrom: r.listingKind === "rental" ? r.availableFrom : null,
          possessionDate: r.listingKind === "rental" ? null : r.possessionDate,
          ready: mu.ready,
          available: r.status === "available",
          amenities: r.amenities ?? [],
          mapUrl: r.lat !== null && r.lng !== null ? mapLink({ lat: r.lat, lng: r.lng }) : null,
          photoId: photos.find((p) => p.projectId === r.projectId)?.id ?? null,
        };
      });
    return {
      firmName: firm?.name ?? "",
      agentName: agent?.name ?? null,
      note: s.note,
      expiresAt: s.expiresAt,
      units: list,
    };
  });
}

/** A project photo on a live share page: only photos of projects the link actually shows. */
export async function sharePhoto(token: string, mediaId: string, now = new Date()) {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const s = await liveShare(tx, tenantId, token, now);
    if (!s) return null;
    const [m] = await tx
      .select({
        id: projectMedia.id,
        projectId: projectMedia.projectId,
        storageKey: projectMedia.storageKey,
        contentType: projectMedia.contentType,
      })
      .from(projectMedia)
      .innerJoin(units, eq(units.projectId, projectMedia.projectId))
      .where(
        and(
          eq(projectMedia.id, mediaId),
          eq(projectMedia.kind, "photo"),
          inArray(units.id, s.unitIds),
        ),
      )
      .limit(1);
    return m ? { tenantId, shareId: s.id, ...m } : null;
  });
}
