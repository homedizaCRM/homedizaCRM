/**
 * M18 shared live inventory.
 *
 * Sharing firm: `inventory_shares` is a secret link to one project's live availability for a named
 * partner firm (prices shown or not, holds allowed or not, an end date). The token is
 * `<tenantId>.<secret>`; a blind index finds it and an encrypted copy lets the firm copy the link
 * again. `partner_hold_requests` are the partner's requests to hold a flat, decided by the sharing
 * firm; they hold the partner staff member's name and firm name (no phone or email).
 *
 * Partner firm: `partner_links` keeps the links it was given (encrypted), so its team can open them
 * under Inventory. The sharing firm is found only from the token and checked inside that firm.
 */
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { HOLD_REQUEST_STATUSES } from "@/lib/sharing";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const holdRequestStatus = pgEnum("hold_request_status", HOLD_REQUEST_STATUSES);

export const inventoryShares = pgTable(
  "inventory_shares",
  {
    id: pk(),
    tenantId: tenantId(),
    projectId: uuid().notNull(),
    /** Who the link is for (a firm's name, typed by the sharing firm). */
    partnerName: text().notNull(),
    tokenHash: text().notNull(),
    tokenEnc: text().notNull(),
    showPrices: boolean().notNull().default(true),
    allowHolds: boolean().notNull().default(true),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    viewCount: integer().notNull().default(0),
    lastViewedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("inventory_shares_token_uq").on(t.tenantId, t.tokenHash),
    index("inventory_shares_project_idx").on(t.tenantId, t.projectId),
    tenantIsolation(),
  ],
);

export const partnerHoldRequests = pgTable(
  "partner_hold_requests",
  {
    id: pk(),
    tenantId: tenantId(),
    shareId: uuid().notNull(),
    unitId: uuid().notNull(),
    /** The partner staff member and firm, as their CRM reported them. */
    requesterName: text().notNull(),
    requesterFirm: text().notNull(),
    hours: integer().notNull(),
    note: text(),
    status: holdRequestStatus().notNull().default("pending"),
    decidedBy: uuid(),
    decidedAt: timestamp({ withTimezone: true }),
    declineReason: text(),
    holdUntil: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("partner_hold_requests_share_idx").on(t.tenantId, t.shareId, t.createdAt),
    index("partner_hold_requests_pending_idx").on(t.tenantId, t.status),
    tenantIsolation(),
  ],
);

export const partnerLinks = pgTable(
  "partner_links",
  {
    id: pk(),
    tenantId: tenantId(),
    /** A name the firm gives the link ("Sabarmati Skyline from Shreeji Developers"). */
    label: text().notNull(),
    tokenEnc: text().notNull(),
    /** Blind index of the token in this firm, so the same link is not added twice. */
    tokenHash: text().notNull(),
    addedBy: uuid().notNull(),
    lastOpenedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("partner_links_token_uq").on(t.tenantId, t.tokenHash), tenantIsolation()],
);
