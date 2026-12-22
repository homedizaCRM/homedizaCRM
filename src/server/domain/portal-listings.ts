import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { diff, record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptField, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  listingFeeds,
  listingPhotos,
  portalListings,
  projects,
  tenants,
  towers,
  units,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { canSaveListing, ForbiddenError, type PolicySubject } from "@/server/policy";
import { deleteObject, objectKey, putObject, storageEnabled } from "@/server/storage";
import { baseType, sniffType } from "@/lib/file-sniff";
import { MAX_MEDIA_BYTES } from "@/lib/inventory-options";
import { maskPhone, normalizePhone } from "@/lib/phone";
import {
  DESCRIPTION_MAX,
  FEED_KINDS,
  HEADLINE_MAX,
  MAX_FEEDS,
  MAX_LISTING_PHOTOS,
  PHOTO_TYPES,
  PORTALS,
  hasContactDetails,
  listingRef,
  type FeedKind,
  type PortalListingStatus,
} from "@/lib/portal-listings";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import { effectiveStatus } from "./inventory";
import { shareTokenTenant } from "./matching";

type Subject = PolicySubject & { tenantId: string; userId: string };

/** Where the encrypted copies live (part of the encryption context). */
export const FEED_TOKEN = { table: "listing_feeds", column: "token" } as const;
export const FEED_PHONE = { table: "listing_feeds", column: "contact_phone" } as const;

export const feedHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `feed:${token}`);
export const feedUrl = (appUrl: string, token: string) =>
  new URL(`/api/feeds/${token}`, appUrl).toString();
export const feedPhotoUrl = (appUrl: string, token: string, photoId: string) =>
  new URL(`/api/feeds/${token}/photo/${photoId}`, appUrl).toString();

const NO_CONTACT = "Leave out phone numbers and emails: the portal shows your contact.";
const portalText = (max: number) => freeText(max).refine((v) => !hasContactDetails(v), NO_CONTACT);

// ---- Listings --------------------------------------------------------------------------------------

async function listingUnit(tx: Tx, unitId: string) {
  const [u] = await tx
    .select({
      id: units.id,
      kind: units.listingKind,
      status: effectiveStatus,
      ownerId: units.ownerId,
    })
    .from(units)
    .where(eq(units.id, unitId))
    .limit(1);
  if (!u) throw new NotFoundError();
  if (u.kind === "primary")
    throw new ValidationError("Only resale and rental homes go on portals from here.");
  return u as typeof u & { kind: FeedKind };
}

async function editableUnit(tx: Tx, ctx: Subject, unitId: string) {
  const u = await listingUnit(tx, unitId);
  if (!canSaveListing(ctx, u.kind)) throw new ForbiddenError();
  return u;
}

export const saveListingInput = z.object({
  unitId: z.uuid(),
  headline: portalText(HEADLINE_MAX).pipe(z.string().min(1, "Write a short headline.")),
  description: portalText(DESCRIPTION_MAX).optional(),
  showPrice: z.boolean().default(true),
});

async function nextRef(tx: Tx, tenantId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`portal_ref:${tenantId}`}))`);
  const [r] = await tx
    .select({
      n: sql<number>`coalesce(max(substring(${portalListings.ref} from 4)::int) - 1000, 0)::int`,
    })
    .from(portalListings);
  return listingRef((r?.n ?? 0) + 1);
}

const auditable = (l: {
  headline: string;
  description: string | null;
  showPrice: boolean;
  status: string;
}) => ({
  headline: l.headline,
  descriptionChars: l.description?.length ?? 0,
  showPrice: l.showPrice,
  status: l.status,
});

export async function saveListing(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof saveListingInput>,
) {
  const u = await editableUnit(tx, ctx, input.unitId);
  const description = input.description?.length ? input.description : null;
  const [before] = await tx
    .select()
    .from(portalListings)
    .where(eq(portalListings.unitId, u.id))
    .limit(1);
  if (before) {
    const [after] = await tx
      .update(portalListings)
      .set({
        headline: input.headline,
        description,
        showPrice: input.showPrice,
        updatedBy: ctx.userId,
      })
      .where(eq(portalListings.id, before.id))
      .returning();
    const d = diff(auditable(before), auditable(after!));
    if (d)
      await record(tx, actor, {
        action: "portal_listing.update",
        entityType: "unit",
        entityId: u.id,
        ...d,
      });
    return { id: before.id, ref: before.ref };
  }
  const id = uuidv7();
  const ref = await nextRef(tx, ctx.tenantId);
  await tx.insert(portalListings).values({
    id,
    tenantId: ctx.tenantId,
    unitId: u.id,
    ref,
    headline: input.headline,
    description,
    showPrice: input.showPrice,
    createdBy: ctx.userId,
    updatedBy: ctx.userId,
  });
  await record(tx, actor, {
    action: "portal_listing.create",
    entityType: "unit",
    entityId: u.id,
    after: { ref, ...auditable({ ...input, description, status: "draft" }) },
  });
  return { id, ref };
}

export const listingStatusInput = z.object({
  unitId: z.uuid(),
  status: z.enum(["live", "paused"]),
});

export async function setListingStatus(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof listingStatusInput>,
  now = new Date(),
) {
  const u = await editableUnit(tx, ctx, input.unitId);
  const [l] = await tx
    .select()
    .from(portalListings)
    .where(eq(portalListings.unitId, u.id))
    .limit(1);
  if (!l) throw new ValidationError("Write the listing first.");
  if (l.status === input.status) return { id: l.id, status: l.status };
  if (input.status === "live") {
    if (u.status !== "available")
      throw new ValidationError("Only available homes can go on portals.");
    const [p] = await tx
      .select({ n: count() })
      .from(listingPhotos)
      .where(eq(listingPhotos.unitId, u.id));
    if (!p?.n) throw new ValidationError("Add at least one photo first.");
  }
  await tx
    .update(portalListings)
    .set({
      status: input.status,
      statusAt: now,
      firstLiveAt: l.firstLiveAt ?? (input.status === "live" ? now : null),
      updatedBy: ctx.userId,
    })
    .where(eq(portalListings.id, l.id));
  await record(tx, actor, {
    action: input.status === "live" ? "portal_listing.publish" : "portal_listing.pause",
    entityType: "unit",
    entityId: u.id,
    before: { status: l.status },
    after: { status: input.status },
  });
  return { id: l.id, status: input.status as PortalListingStatus };
}

// ---- Photos ----------------------------------------------------------------------------------------

export const listingPhotoInput = z.object({ unitId: z.uuid(), file: z.instanceof(File) });

export async function uploadListingPhoto(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof listingPhotoInput>,
) {
  const u = await editableUnit(tx, ctx, input.unitId);
  if (!storageEnabled()) throw new ValidationError("File storage is not set up yet.");
  const [have] = await tx
    .select({ n: count(), top: sql<number>`coalesce(max(${listingPhotos.position}), -1)::int` })
    .from(listingPhotos)
    .where(eq(listingPhotos.unitId, u.id));
  if ((have?.n ?? 0) >= MAX_LISTING_PHOTOS)
    throw new ValidationError(`A listing can have up to ${MAX_LISTING_PHOTOS} photos.`);
  const f = input.file;
  if (f.size === 0 || f.size > MAX_MEDIA_BYTES)
    throw new ValidationError("Photos can be up to 4 MB.", { file: ["Photos can be up to 4 MB."] });
  const bytes = new Uint8Array(await f.arrayBuffer());
  const sniffed = sniffType(bytes);
  const declared = baseType(f.type || "");
  if (
    !sniffed ||
    !(PHOTO_TYPES as readonly string[]).includes(sniffed) ||
    (declared && declared !== sniffed)
  )
    throw new ValidationError("Use JPG, PNG or WEBP.", { file: ["Use JPG, PNG or WEBP."] });
  const key = objectKey(ctx.tenantId, "listings");
  await putObject(ctx.tenantId, key, bytes, sniffed);
  const id = uuidv7();
  await tx.insert(listingPhotos).values({
    id,
    tenantId: ctx.tenantId,
    unitId: u.id,
    contentType: sniffed,
    sizeBytes: f.size,
    storageKey: key,
    position: (have?.top ?? -1) + 1,
    uploadedBy: ctx.userId,
  });
  await record(tx, actor, {
    action: "portal_listing.photo.upload",
    entityType: "unit",
    entityId: u.id,
    after: { photoId: id, contentType: sniffed, sizeBytes: f.size },
  });
  return { id };
}

async function photoRow(tx: Tx, photoId: string) {
  const [p] = await tx.select().from(listingPhotos).where(eq(listingPhotos.id, photoId)).limit(1);
  if (!p) throw new NotFoundError();
  return p;
}

export async function removeListingPhoto(tx: Tx, ctx: Subject, actor: AuditActor, photoId: string) {
  const p = await photoRow(tx, photoId);
  const u = await editableUnit(tx, ctx, p.unitId);
  await tx.delete(listingPhotos).where(eq(listingPhotos.id, p.id));
  await record(tx, actor, {
    action: "portal_listing.photo.remove",
    entityType: "unit",
    entityId: u.id,
    before: { photoId: p.id },
  });
  await deleteObject(ctx.tenantId, p.storageKey);
  return { id: p.id };
}

/** Make a photo the first one portals show. */
export async function coverListingPhoto(tx: Tx, ctx: Subject, actor: AuditActor, photoId: string) {
  const p = await photoRow(tx, photoId);
  const u = await editableUnit(tx, ctx, p.unitId);
  const all = await tx
    .select({ id: listingPhotos.id })
    .from(listingPhotos)
    .where(eq(listingPhotos.unitId, u.id))
    .orderBy(asc(listingPhotos.position), asc(listingPhotos.createdAt));
  const order = [p.id, ...all.map((x) => x.id).filter((x) => x !== p.id)];
  for (const [i, id] of order.entries())
    await tx.update(listingPhotos).set({ position: i }).where(eq(listingPhotos.id, id));
  await record(tx, actor, {
    action: "portal_listing.photo.cover",
    entityType: "unit",
    entityId: u.id,
    after: { photoId: p.id },
  });
  return { id: p.id };
}

/** Erasure of an owner: their homes come off the portals (paused); the text names no one. */
export async function pauseOwnerListings(tx: Tx, ownerId: string, now = new Date()) {
  const ids = tx.select({ id: units.id }).from(units).where(eq(units.ownerId, ownerId));
  const rows = await tx
    .update(portalListings)
    .set({ status: "paused", statusAt: now })
    .where(and(inArray(portalListings.unitId, ids), eq(portalListings.status, "live")))
    .returning({ id: portalListings.id });
  return rows.length;
}

// ---- Feeds -----------------------------------------------------------------------------------------

export const createFeedInput = z.object({
  portal: z.enum(PORTALS),
  name: freeText(80).pipe(z.string().min(1, "Give the feed a name.")),
  kinds: z
    .array(z.enum(FEED_KINDS))
    .min(1, "Pick resale, rental or both.")
    .max(2)
    .transform((k) => [...new Set(k)]),
  contactName: freeText(80).pipe(z.string().min(1, "Who should buyers contact?")),
  contactPhone: z
    .string()
    .trim()
    .max(20)
    .transform((v, c) => {
      const e = normalizePhone(v);
      if (!e) {
        c.addIssue({ code: "custom", message: "Enter a valid mobile number." });
        return z.NEVER;
      }
      return e;
    }),
});

export async function createFeed(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof createFeedInput>,
  appUrl: string,
) {
  const [n] = await tx
    .select({ n: count() })
    .from(listingFeeds)
    .where(isNull(listingFeeds.revokedAt));
  if ((n?.n ?? 0) >= MAX_FEEDS)
    throw new ValidationError(`A firm can have up to ${MAX_FEEDS} feeds.`);
  const token = `${ctx.tenantId}.${randomBytes(24).toString("base64url")}`;
  const id = uuidv7();
  await tx.insert(listingFeeds).values({
    id,
    tenantId: ctx.tenantId,
    portal: input.portal,
    name: input.name,
    kinds: input.kinds,
    tokenHash: feedHash(ctx.tenantId, token),
    tokenEnc: await encryptField(tx, ctx.tenantId, FEED_TOKEN, token),
    contactName: input.contactName,
    contactPhoneEnc: await encryptField(tx, ctx.tenantId, FEED_PHONE, input.contactPhone),
    createdBy: ctx.userId,
  });
  // Neither the token nor the full number goes into the audit log.
  await record(tx, actor, {
    action: "listing_feed.create",
    entityType: "listing_feed",
    entityId: id,
    after: {
      portal: input.portal,
      name: input.name,
      kinds: input.kinds,
      contactName: input.contactName,
      contactPhone: maskPhone(input.contactPhone),
    },
  });
  return { id, url: feedUrl(appUrl, token) };
}

export async function revokeFeed(tx: Tx, actor: AuditActor, id: string, now = new Date()) {
  const [f] = await tx.select().from(listingFeeds).where(eq(listingFeeds.id, id)).limit(1);
  if (!f) throw new NotFoundError();
  if (f.revokedAt) return { id };
  await tx.update(listingFeeds).set({ revokedAt: now }).where(eq(listingFeeds.id, id));
  await record(tx, actor, {
    action: "listing_feed.revoke",
    entityType: "listing_feed",
    entityId: id,
    before: { name: f.name, portal: f.portal },
  });
  return { id };
}

export async function feedUrlFor(tx: Tx, tenantId: string, tokenEnc: string, appUrl: string) {
  return feedUrl(appUrl, await decryptField(tx, tenantId, FEED_TOKEN, tokenEnc));
}

// ---- The public feed -------------------------------------------------------------------------------

export type FeedListing = {
  ref: string;
  kind: FeedKind;
  headline: string;
  description: string | null;
  propertyType: string;
  bhk: number | null;
  carpetSqft: number | null;
  superSqft: number | null;
  floor: number | null;
  totalFloors: number | null;
  facing: string | null;
  furnishing: string | null;
  ageYears: number | null;
  parkings: number | null;
  /** Rupees (whole), or null when the firm hides the price. */
  price: number | null;
  rent: number | null;
  deposit: number | null;
  maintenance: number | null;
  availableFrom: string | null;
  society: string | null;
  locality: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  photos: string[];
  updatedAt: Date;
};

export type FeedDoc = {
  firm: string;
  feed: string;
  generatedAt: Date;
  contact: { name: string; phone: string };
  listings: FeedListing[];
};

const rupees = (p: bigint | null) => (p === null ? null : Number(p / 100n));

async function liveFeed(tx: Tx, tenantId: string, token: string) {
  const [f] = await tx
    .select()
    .from(listingFeeds)
    .where(
      and(eq(listingFeeds.tokenHash, feedHash(tenantId, token)), isNull(listingFeeds.revokedAt)),
    )
    .limit(1);
  return f ?? null;
}

/** What a feed holds now: live listings of its kinds on available homes that have photos. */
export async function feedListings(
  tx: Tx,
  kinds: FeedKind[],
  photoUrl: (id: string) => string,
): Promise<FeedListing[]> {
  const rows = await tx
    .select({
      unitId: units.id,
      ref: portalListings.ref,
      kind: units.listingKind,
      headline: portalListings.headline,
      description: portalListings.description,
      showPrice: portalListings.showPrice,
      updatedAt: sql<Date>`greatest(${portalListings.updatedAt}, ${units.updatedAt})`,
      propertyType: units.propertyType,
      bhk: units.bhk,
      carpetSqft: units.carpetSqft,
      superSqft: units.superSqft,
      floor: units.floor,
      totalFloors: towers.totalFloors,
      facing: units.facing,
      furnishing: units.furnishing,
      ageYears: units.ageYears,
      parkings: units.parkings,
      pricePaise: units.pricePaise,
      rentPaise: units.rentPaise,
      depositPaise: units.depositPaise,
      maintenancePaise: units.maintenancePaise,
      availableFrom: units.availableFrom,
      society: sql<string | null>`coalesce(${units.society}, ${projects.name})`,
      locality: sql<string | null>`coalesce(${units.locality}, ${projects.locality})`,
      city: sql<string | null>`coalesce(${units.city}, ${projects.city})`,
      lat: projects.lat,
      lng: projects.lng,
    })
    .from(portalListings)
    .innerJoin(units, eq(units.id, portalListings.unitId))
    .leftJoin(projects, eq(projects.id, units.projectId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(
      and(
        eq(portalListings.status, "live"),
        inArray(units.listingKind, kinds),
        sql`${effectiveStatus} = 'available'`,
      ),
    )
    .orderBy(asc(portalListings.ref));
  if (!rows.length) return [];
  const photos = await tx
    .select({ id: listingPhotos.id, unitId: listingPhotos.unitId })
    .from(listingPhotos)
    .where(
      inArray(
        listingPhotos.unitId,
        rows.map((r) => r.unitId),
      ),
    )
    .orderBy(asc(listingPhotos.position), asc(listingPhotos.createdAt));
  const byUnit = new Map<string, string[]>();
  for (const p of photos) byUnit.set(p.unitId, [...(byUnit.get(p.unitId) ?? []), photoUrl(p.id)]);
  return rows
    .filter((r) => byUnit.has(r.unitId))
    .map((r) => {
      const rental = r.kind === "rental";
      return {
        ref: r.ref,
        kind: r.kind as FeedKind,
        headline: r.headline,
        description: r.description,
        propertyType: r.propertyType,
        bhk: r.bhk,
        carpetSqft: r.carpetSqft,
        superSqft: r.superSqft,
        floor: r.floor,
        totalFloors: r.totalFloors,
        facing: r.facing,
        furnishing: r.furnishing,
        ageYears: r.ageYears,
        parkings: r.parkings,
        price: !rental && r.showPrice ? rupees(r.pricePaise) : null,
        rent: rental && r.showPrice ? rupees(r.rentPaise) : null,
        deposit: rental && r.showPrice ? rupees(r.depositPaise) : null,
        maintenance: rental && r.showPrice ? rupees(r.maintenancePaise) : null,
        availableFrom: rental ? r.availableFrom : null,
        society: r.society,
        locality: r.locality,
        city: r.city,
        lat: r.lat,
        lng: r.lng,
        photos: byUnit.get(r.unitId)!,
        updatedAt: new Date(r.updatedAt),
      };
    });
}

/**
 * The public feed. The firm comes only from the token, trusted only once a live feed with the
 * token's blind index exists inside it (under RLS). Fetches are counted; the audit log notes a
 * fetch at most once an hour per feed, since portals poll.
 */
export async function openFeed(
  token: string,
  appUrl: string,
  meta: { ip: string | null; userAgent: string | null; requestId: string | null },
  now = new Date(),
): Promise<FeedDoc | null> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const f = await liveFeed(tx, tenantId, token);
    if (!f) return null;
    await tx
      .update(listingFeeds)
      .set({ fetchCount: sql`${listingFeeds.fetchCount} + 1`, lastFetchedAt: now })
      .where(eq(listingFeeds.id, f.id));
    const listings = await feedListings(tx, f.kinds, (id) => feedPhotoUrl(appUrl, token, id));
    if (!f.lastFetchedAt || now.getTime() - f.lastFetchedAt.getTime() > 3_600_000)
      await record(
        tx,
        { tenantId, userId: null, kind: "system", ...meta },
        {
          action: "listing_feed.fetch",
          entityType: "listing_feed",
          entityId: f.id,
          after: { listings: listings.length },
        },
      );
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    return {
      firm: firm?.name ?? "",
      feed: f.name,
      generatedAt: now,
      contact: {
        name: f.contactName,
        phone: await decryptField(tx, tenantId, FEED_PHONE, f.contactPhoneEnc),
      },
      listings,
    };
  });
}

/** A photo in a feed: it must belong to a listing the feed currently carries. */
export async function feedPhoto(token: string, photoId: string) {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const f = await liveFeed(tx, tenantId, token);
    if (!f) return null;
    const [p] = await tx
      .select({
        id: listingPhotos.id,
        storageKey: listingPhotos.storageKey,
        contentType: listingPhotos.contentType,
      })
      .from(listingPhotos)
      .innerJoin(units, eq(units.id, listingPhotos.unitId))
      .innerJoin(portalListings, eq(portalListings.unitId, units.id))
      .where(
        and(
          eq(listingPhotos.id, photoId),
          eq(portalListings.status, "live"),
          inArray(units.listingKind, f.kinds),
          sql`${effectiveStatus} = 'available'`,
        ),
      )
      .limit(1);
    return p ? { ...p, tenantId, feedId: f.id } : null;
  });
}
