import "server-only";
import { and, asc, count, desc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { listingFeeds, listingPhotos, portalListings, projects, units } from "@/server/db/schema";
import { effectiveStatus } from "@/server/domain/inventory";
import { FEED_PHONE, feedListings, feedUrlFor } from "@/server/domain/portal-listings";
import { decryptField } from "@/server/crypto";
import { env } from "@/server/env";
import { defineQuery } from "@/server/ops/define";
import { NotFoundError } from "@/server/ops/errors";
import { can, canSaveListing } from "@/server/policy";
import { formatPhone } from "@/lib/phone";
import {
  FEED_KINDS,
  feedBlock,
  type FeedKind,
  type Portal,
  type PortalListingStatus,
} from "@/lib/portal-listings";

const photoSrc = (id: string) => `/api/listing-photos/${id}`;

/** The portal listing card on a resale or rental home. Null for project (primary) units. */
export const unitListing = defineQuery({
  name: "portalListings.forUnit",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ unitId: z.uuid() }),
  probe: (b) => ({ unitId: b.rentalUnitId }),
  handler: async ({ tx, ctx, input }) => {
    const [u] = await tx
      .select({ id: units.id, kind: units.listingKind, status: effectiveStatus })
      .from(units)
      .where(eq(units.id, input.unitId))
      .limit(1);
    if (!u) throw new NotFoundError();
    if (u.kind === "primary") return null;
    const [l] = await tx
      .select()
      .from(portalListings)
      .where(eq(portalListings.unitId, u.id))
      .limit(1);
    const photos = await tx
      .select({ id: listingPhotos.id })
      .from(listingPhotos)
      .where(eq(listingPhotos.unitId, u.id))
      .orderBy(asc(listingPhotos.position), asc(listingPhotos.createdAt));
    const [feeds] = await tx
      .select({ n: count() })
      .from(listingFeeds)
      .where(and(isNull(listingFeeds.revokedAt), sql`${u.kind} = any(${listingFeeds.kinds})`));
    return {
      unitId: u.id,
      kind: u.kind as FeedKind,
      unitStatus: u.status,
      listing: l
        ? {
            ref: l.ref,
            headline: l.headline,
            description: l.description ?? "",
            showPrice: l.showPrice,
            status: l.status,
            statusAt: l.statusAt,
            block: feedBlock(l.status, u.status, photos.length),
          }
        : null,
      photos: photos.map((p) => ({ id: p.id, src: photoSrc(p.id) })),
      feeds: feeds?.n ?? 0,
      can: { edit: canSaveListing(ctx, u.kind as FeedKind) },
    };
  },
});
export type UnitListing = NonNullable<Awaited<ReturnType<typeof unitListing.run>>>;

async function feedRows(tx: Tx, tenantId: string, appUrl: string) {
  const rows = await tx
    .select()
    .from(listingFeeds)
    .where(isNull(listingFeeds.revokedAt))
    .orderBy(desc(listingFeeds.createdAt));
  const out = [];
  for (const f of rows) {
    const items = await feedListings(tx, f.kinds, () => "");
    out.push({
      id: f.id,
      name: f.name,
      portal: f.portal as Portal,
      kinds: f.kinds,
      url: await feedUrlFor(tx, tenantId, f.tokenEnc, appUrl),
      contactName: f.contactName,
      contactPhone: formatPhone(await decryptField(tx, tenantId, FEED_PHONE, f.contactPhoneEnc)),
      listings: items.length,
      fetchCount: f.fetchCount,
      lastFetchedAt: f.lastFetchedAt,
      createdAt: f.createdAt,
    });
  }
  return out;
}

/** Inventory → Portals: every listing with why it is or isn't on portals, homes not listed yet, and feeds. */
export const portalOverview = defineQuery({
  name: "portalListings.overview",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const photoCount = sql<number>`(select count(*)::int from ${listingPhotos} where ${listingPhotos.unitId} = ${units.id})`;
    const place = sql<string | null>`coalesce(${units.society}, ${projects.name})`;
    const area = sql<string | null>`coalesce(${units.locality}, ${projects.locality})`;
    const cover = sql<
      string | null
    >`(select ${listingPhotos.id}::text from ${listingPhotos} where ${listingPhotos.unitId} = ${units.id} order by ${listingPhotos.position}, ${listingPhotos.createdAt} limit 1)`;
    const rows = await tx
      .select({
        unitId: units.id,
        ref: portalListings.ref,
        headline: portalListings.headline,
        status: portalListings.status,
        statusAt: portalListings.statusAt,
        kind: units.listingKind,
        unitStatus: effectiveStatus,
        bhk: units.bhk,
        place,
        area,
        pricePaise: units.pricePaise,
        rentPaise: units.rentPaise,
        photos: photoCount,
        cover,
      })
      .from(portalListings)
      .innerJoin(units, eq(units.id, portalListings.unitId))
      .leftJoin(projects, eq(projects.id, units.projectId))
      .orderBy(desc(portalListings.statusAt))
      .limit(300);
    const unlisted = await tx
      .select({
        unitId: units.id,
        kind: units.listingKind,
        bhk: units.bhk,
        place,
        area,
        pricePaise: units.pricePaise,
        rentPaise: units.rentPaise,
      })
      .from(units)
      .leftJoin(projects, eq(projects.id, units.projectId))
      .where(
        and(
          inArray(units.listingKind, [...FEED_KINDS]),
          sql`${effectiveStatus} = 'available'`,
          notExists(
            tx
              .select({ x: sql`1` })
              .from(portalListings)
              .where(eq(portalListings.unitId, units.id)),
          ),
        ),
      )
      .orderBy(desc(units.createdAt))
      .limit(50);
    const listings = rows.map((r) => ({
      ...r,
      kind: r.kind as FeedKind,
      status: r.status as PortalListingStatus,
      block: feedBlock(r.status, r.unitStatus, r.photos),
      coverSrc: r.cover ? photoSrc(r.cover) : null,
    }));
    const manageFeeds = can(ctx, "settings.manage");
    return {
      listings,
      unlisted: unlisted.map((u) => ({ ...u, kind: u.kind as FeedKind })),
      counts: {
        onPortals: listings.filter((l) => l.block === null).length,
        live: listings.filter((l) => l.status === "live").length,
        draft: listings.filter((l) => l.status === "draft").length,
      },
      feeds: manageFeeds ? await feedRows(tx, ctx.tenantId, env().APP_URL) : null,
      can: {
        feeds: manageFeeds,
        edit: can(ctx, "inventory.manage") || can(ctx, "owner.manage"),
      },
    };
  },
});
export type PortalOverview = Awaited<ReturnType<typeof portalOverview.run>>;
