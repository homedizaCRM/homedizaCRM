/**
 * M19 channel partner portal.
 *
 * `channel_partner_profiles`: one per partner member of the firm: the partner's business name, RERA
 * agent number and payout rate. Business details, no phone, email or PAN.
 *
 * `channel_partner_registrations`: one per lead a partner registered, with the end of its protection
 * window. Staff can release a registration (no payout) or extend it.
 *
 * `channel_partner_payouts`: one per booking made by a protected buyer: the rate and amount owed to
 * the partner, then paid (date and bank reference) or cancelled with the booking.
 */
import {
  bigint,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { DEFAULT_PAYOUT_BPS, PAYOUT_STATUSES } from "@/lib/channel-partners";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const payoutStatus = pgEnum("channel_payout_status", PAYOUT_STATUSES);

export const channelPartnerProfiles = pgTable(
  "channel_partner_profiles",
  {
    tenantId: tenantId(),
    userId: uuid().notNull(),
    /** The partner's business name, e.g. "Navrangpura Homes". */
    firmName: text().notNull(),
    reraNumber: text(),
    payoutBps: integer().notNull().default(DEFAULT_PAYOUT_BPS),
    updatedBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId] }), tenantIsolation()],
);

export const channelPartnerRegistrations = pgTable(
  "channel_partner_registrations",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid().notNull(),
    /** The buyer, so a booking on another lead of the same person still counts. */
    contactId: uuid().notNull(),
    partnerUserId: uuid().notNull(),
    registeredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    protectedUntil: timestamp({ withTimezone: true }).notNull(),
    releasedAt: timestamp({ withTimezone: true }),
    releasedBy: uuid(),
    releaseReason: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("channel_partner_registrations_lead_uq").on(t.tenantId, t.leadId),
    index("channel_partner_registrations_partner_idx").on(t.tenantId, t.partnerUserId),
    index("channel_partner_registrations_contact_idx").on(t.tenantId, t.contactId),
    tenantIsolation(),
  ],
);

export const channelPartnerPayouts = pgTable(
  "channel_partner_payouts",
  {
    id: pk(),
    tenantId: tenantId(),
    bookingId: uuid().notNull(),
    registrationId: uuid().notNull(),
    partnerUserId: uuid().notNull(),
    payoutBps: integer().notNull(),
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    status: payoutStatus().notNull().default("due"),
    paidOn: date(),
    /** Bank transfer reference (UTR or cheque number); no account numbers. */
    reference: text(),
    paidBy: uuid(),
    cancelledAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("channel_partner_payouts_booking_uq").on(t.tenantId, t.bookingId),
    index("channel_partner_payouts_partner_idx").on(t.tenantId, t.partnerUserId),
    tenantIsolation(),
  ],
);
