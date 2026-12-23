/**
 * M46 resale offers and deals.
 *
 * `resale_offers`: a buyer's (lead's) offer on an owner's resale flat, the seller's latest counter,
 * and how it ended. At most one live (open or countered) offer per buyer per flat.
 * `resale_deals`: the sale agreed from an offer: price, token, agreement (banakhat) and
 * registration dates, the title papers collected (paper → day), and the brokerage agreed from the
 * seller and from the buyer (billed on `invoices.resale_deal_id` / `resale_side`). At most one
 * deal per flat that is not cancelled. Notes are free text: cleared on erasure, and closed deals
 * without an invoice are removed by the retention job.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { DEAL_STATUSES, OFFER_STATUSES } from "@/lib/resale";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { leads } from "./crm";
import { units } from "./inventory";

export const resaleOfferStatus = pgEnum("resale_offer_status", OFFER_STATUSES);
export const resaleDealStatus = pgEnum("resale_deal_status", DEAL_STATUSES);

export const resaleOffers = pgTable(
  "resale_offers",
  {
    id: pk(),
    tenantId: tenantId(),
    unitId: uuid()
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    counterPaise: bigint({ mode: "bigint" }),
    status: resaleOfferStatus().notNull().default("open"),
    validTill: date(),
    note: text(),
    offeredOn: date().notNull(),
    decidedOn: date(),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("resale_offers_unit_idx").on(t.tenantId, t.unitId, t.status),
    index("resale_offers_lead_idx").on(t.tenantId, t.leadId),
    uniqueIndex("resale_offers_one_live_uq")
      .on(t.tenantId, t.unitId, t.leadId)
      .where(sql`status IN ('open', 'countered')`),
    tenantIsolation(),
  ],
);

export const resaleDeals = pgTable(
  "resale_deals",
  {
    id: pk(),
    tenantId: tenantId(),
    unitId: uuid()
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    /** The seller: a contact with owner_since (the flat's owner when the deal started). */
    ownerId: uuid().notNull(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id),
    offerId: uuid().references(() => resaleOffers.id, { onDelete: "set null" }),
    agentId: uuid(),
    status: resaleDealStatus().notNull().default("token"),
    pricePaise: bigint({ mode: "bigint" }).notNull(),
    tokenPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    tokenOn: date().notNull(),
    agreementOn: date(),
    registrationOn: date(),
    brokerageSellerPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    brokerageBuyerPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    /** Title paper → the day it was collected (YYYY-MM-DD). */
    papers: jsonb().$type<Record<string, string>>().notNull().default({}),
    notes: text(),
    cancelledOn: date(),
    cancelReason: text(),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("resale_deals_status_idx").on(t.tenantId, t.status),
    index("resale_deals_lead_idx").on(t.tenantId, t.leadId),
    index("resale_deals_owner_idx").on(t.tenantId, t.ownerId),
    uniqueIndex("resale_deals_one_live_uq")
      .on(t.tenantId, t.unitId)
      .where(sql`status <> 'cancelled'`),
    tenantIsolation(),
  ],
);
