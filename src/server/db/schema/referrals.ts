/**
 * M38 referral rewards.
 *
 * `referrers`: a buyer (a contact) who can refer friends, with a short code staff can type and a
 * private link (`/r/<token>`, stored hashed for lookup and encrypted so it can be shown again).
 * `referrals`: a lead that a referrer brought in, through their link or tagged by staff.
 * `referral_rewards`: what the firm owes the referrer once a referred lead books (earned → paid, or
 * cancelled with the booking). Ids, amounts and dates only: no personal data, so nothing for the
 * retention job; erasure of the referrer's contact switches their link off.
 */
import { bigint, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { ReferralVia, RewardKind, RewardStatus } from "@/lib/referrals";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";
import { contacts, leads } from "./crm";
import { bookings } from "./bookings";

export const referrers = pgTable(
  "referrers",
  {
    id: pk(),
    tenantId: tenantId(),
    contactId: uuid()
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    /** The buyer's lead the link was made from (for scope and the link back). */
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    code: text().notNull(),
    tokenHash: text().notNull(),
    tokenEnc: text(),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("referrers_contact_idx").on(t.tenantId, t.contactId),
    uniqueIndex("referrers_code_idx").on(t.tenantId, t.code),
    uniqueIndex("referrers_token_idx").on(t.tenantId, t.tokenHash),
    tenantIsolation(),
  ],
);

export const referrals = pgTable(
  "referrals",
  {
    id: pk(),
    tenantId: tenantId(),
    referrerId: uuid()
      .notNull()
      .references(() => referrers.id, { onDelete: "cascade" }),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    via: text().$type<ReferralVia>().notNull(),
    createdBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("referrals_lead_idx").on(t.tenantId, t.leadId),
    index("referrals_referrer_idx").on(t.tenantId, t.referrerId, t.createdAt),
    tenantIsolation(),
  ],
);

export const referralRewards = pgTable(
  "referral_rewards",
  {
    id: pk(),
    tenantId: tenantId(),
    referralId: uuid()
      .notNull()
      .references(() => referrals.id, { onDelete: "cascade" }),
    referrerId: uuid()
      .notNull()
      .references(() => referrers.id, { onDelete: "cascade" }),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    kind: text().$type<RewardKind>().notNull(),
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    /** For a gift: what it is ("Amazon voucher"). */
    note: text(),
    status: text().$type<RewardStatus>().notNull().default("earned"),
    paidAt: timestamp({ withTimezone: true }),
    paidBy: uuid(),
    /** UPI or bank reference, or how the gift was handed over. */
    paidRef: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("referral_rewards_booking_idx").on(t.tenantId, t.bookingId),
    index("referral_rewards_status_idx").on(t.tenantId, t.status, t.createdAt),
    tenantIsolation(),
  ],
);
