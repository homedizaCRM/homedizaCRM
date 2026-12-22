/**
 * M30 portal listing feed.
 *
 * `portal_listings`: one per resale or rental flat the firm advertises: a headline and description
 * written for portals, whether the price shows, and draft / live / paused. No owner details.
 * `listing_photos`: the flat's photos for portals, in the private bucket (not personal data).
 * `listing_feeds`: a secret link per portal. The token is `<tenantId>.<secret>`; a blind index
 * finds it and an encrypted copy lets the firm copy the link again. The contact phone shown on the
 * listings (the firm's sales number) is stored encrypted.
 */
import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { FeedKind, Portal, PortalListingStatus } from "@/lib/portal-listings";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { units } from "./inventory";

export const portalListings = pgTable(
  "portal_listings",
  {
    id: pk(),
    tenantId: tenantId(),
    unitId: uuid()
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    /** Public code portals show ("HZ-1004"), unique in the firm. */
    ref: text().notNull(),
    headline: text().notNull(),
    description: text(),
    showPrice: boolean().notNull().default(true),
    status: text().$type<PortalListingStatus>().notNull().default("draft"),
    firstLiveAt: timestamp({ withTimezone: true }),
    statusAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("portal_listings_unit_uq").on(t.tenantId, t.unitId),
    uniqueIndex("portal_listings_ref_uq").on(t.tenantId, t.ref),
    index("portal_listings_status_idx").on(t.tenantId, t.status),
    tenantIsolation(),
  ],
);

export const listingPhotos = pgTable(
  "listing_photos",
  {
    id: pk(),
    tenantId: tenantId(),
    unitId: uuid()
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    storageKey: text().notNull(),
    position: integer().notNull().default(0),
    uploadedBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index("listing_photos_unit_idx").on(t.tenantId, t.unitId, t.position), tenantIsolation()],
);

export const listingFeeds = pgTable(
  "listing_feeds",
  {
    id: pk(),
    tenantId: tenantId(),
    portal: text().$type<Portal>().notNull(),
    /** A name the firm gives the feed ("99acres resale"). */
    name: text().notNull(),
    kinds: text().array().$type<FeedKind[]>().notNull(),
    tokenHash: text().notNull(),
    tokenEnc: text().notNull(),
    /** Who buyers on the portal should contact: a name and the firm's sales number (encrypted). */
    contactName: text().notNull(),
    contactPhoneEnc: text().notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    fetchCount: integer().notNull().default(0),
    lastFetchedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("listing_feeds_token_uq").on(t.tenantId, t.tokenHash), tenantIsolation()],
);
