/**
 * M24 campaigns and ad spend. A campaign sends one WhatsApp template or one email to the leads a
 * filter picks (under the sender's lead scope), only to people with marketing consent. The list of
 * people is kept per campaign (ids only); email unsubscribe links are stored as a hash.
 * Ad spend is per month and lead source, with an optional campaign label.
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
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  CAMPAIGN_CHANNELS,
  CAMPAIGN_STATUSES,
  EMPTY_AUDIENCE,
  RECIPIENT_STATUSES,
  SKIP_REASONS,
  type Audience,
} from "@/lib/campaigns";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { leadSource } from "./crm";

export const campaignChannel = pgEnum("campaign_channel", CAMPAIGN_CHANNELS);
export const campaignStatus = pgEnum("campaign_status", CAMPAIGN_STATUSES);
export const campaignRecipientStatus = pgEnum("campaign_recipient_status", RECIPIENT_STATUSES);
export const campaignSkipReason = pgEnum("campaign_skip_reason", SKIP_REASONS);

export const campaigns = pgTable(
  "campaigns",
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    channel: campaignChannel().notNull(),
    status: campaignStatus().notNull().default("draft"),
    audience: jsonb().$type<Audience>().notNull().default(EMPTY_AUDIENCE),
    /** WhatsApp: an approved marketing template. */
    templateId: uuid(),
    /** Values for the template's free-text fields (for example a brochure link); no personal data. */
    templateCustom: jsonb().$type<string[]>().notNull().default([]),
    /** Email: subject and body written by the firm (placeholders, no personal data). */
    emailSubject: text(),
    emailBody: text(),
    /** The day (IST) a scheduled campaign goes out, at 10 am. */
    sendOn: date(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    /** Who pressed Send; messages go out in their name and under their lead scope. */
    sentBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("campaigns_status_idx").on(t.tenantId, t.status), tenantIsolation()],
);

export const campaignRecipients = pgTable(
  "campaign_recipients",
  {
    id: pk(),
    tenantId: tenantId(),
    campaignId: uuid().notNull(),
    leadId: uuid().notNull(),
    contactId: uuid().notNull(),
    status: campaignRecipientStatus().notNull().default("queued"),
    skipReason: campaignSkipReason(),
    /** WhatsApp: the message row (delivery and read come from it). */
    messageId: uuid(),
    /** Email: blind index of the unsubscribe token sent in that email. */
    unsubHash: text(),
    sentAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("campaign_recipients_contact_uq").on(t.tenantId, t.campaignId, t.contactId),
    index("campaign_recipients_status_idx").on(t.tenantId, t.campaignId, t.status),
    index("campaign_recipients_lead_idx").on(t.tenantId, t.leadId),
    uniqueIndex("campaign_recipients_unsub_uq")
      .on(t.tenantId, t.unsubHash)
      .where(sql`unsub_hash IS NOT NULL`),
    tenantIsolation(),
  ],
);

export const adSpends = pgTable(
  "ad_spends",
  {
    id: pk(),
    tenantId: tenantId(),
    /** First day of the month. */
    month: date().notNull(),
    source: leadSource().notNull(),
    /** Optional ad campaign name; matches the lead's sub-source (case ignored). "" = whole source. */
    label: text().notNull().default(""),
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    note: text(),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("ad_spends_month_source_uq").on(t.tenantId, t.month, t.source, t.label),
    tenantIsolation(),
  ],
);
