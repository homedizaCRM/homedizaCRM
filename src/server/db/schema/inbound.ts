/**
 * Capture and routing (M3): lead sources with secret URLs, the raw inbound log, routing rules and
 * in-app notifications. RLS via tenantIsolation here; FORCE, tenant FKs and grants in
 * 0006_m3_security. Raw payloads hold PII, so they are stored only encrypted (payload_enc).
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  INBOUND_CHANNELS,
  INBOUND_STATUSES,
  NOTIFICATION_KINDS,
  ROUTING_STRATEGIES,
  type InboundChannel,
  type LeadSource,
} from "@/lib/lead-options";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { leadSource, leads } from "./crm";
import { projects } from "./inventory";

export const inboundChannel = pgEnum("inbound_channel", INBOUND_CHANNELS);
export const inboundStatus = pgEnum("inbound_status", INBOUND_STATUSES);
export const routingStrategy = pgEnum("routing_strategy", ROUTING_STRATEGIES);
export const notificationKind = pgEnum("notification_kind", NOTIFICATION_KINDS);

/** What a hosted web form shows. No PII. */
export type WebFormConfig = {
  title: string;
  intro: string | null;
  askEmail: boolean;
  askBudget: boolean;
  askMessage: boolean;
  thanks: string | null;
};

export const inboundSources = pgTable(
  "inbound_sources",
  {
    id: pk(),
    tenantId: tenantId(),
    channel: inboundChannel().notNull(),
    name: text().notNull(),
    /** `<tenantId>.<secret>`; encrypted so admins can copy the URL again. */
    tokenEnc: text().notNull(),
    /** Blind index of the token, for lookup. */
    tokenHash: text().notNull(),
    /** Meta lead ads: the app secret (signature check) and page access token (lead fetch). */
    appSecretEnc: text(),
    pageTokenEnc: text(),
    leadSource: leadSource().notNull().default("other"),
    subSource: text(),
    projectId: uuid().references(() => projects.id, { onDelete: "set null" }),
    form: jsonb().$type<WebFormConfig>(),
    active: boolean().notNull().default(true),
    lastReceivedAt: timestamp({ withTimezone: true }),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("inbound_sources_token_uq").on(t.tokenHash), tenantIsolation()],
);

export const inboundLeads = pgTable(
  "inbound_leads",
  {
    id: pk(),
    tenantId: tenantId(),
    sourceId: uuid()
      .notNull()
      .references(() => inboundSources.id, { onDelete: "cascade" }),
    channel: inboundChannel().notNull(),
    /** Provider id (Google lead_id, Meta leadgen_id, call sid) so retries never double-create. */
    externalId: text(),
    /** Raw payload as received, encrypted (it contains names, phones and emails). */
    payloadEnc: text().notNull(),
    status: inboundStatus().notNull().default("received"),
    /** Error key (see messages inbound.errors), never the payload. */
    error: text(),
    leadId: uuid().references(() => leads.id, { onDelete: "set null" }),
    attempts: integer().notNull().default(0),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index("inbound_leads_tenant_received_idx").on(t.tenantId, t.receivedAt),
    index("inbound_leads_status_idx").on(t.tenantId, t.status),
    uniqueIndex("inbound_leads_external_uq")
      .on(t.tenantId, t.sourceId, t.externalId)
      .where(sql`external_id IS NOT NULL`),
    tenantIsolation(),
  ],
);

/** A rule matches when every criterion it sets matches (empty = any). */
export type RoutingMatch = {
  channels?: InboundChannel[];
  sources?: LeadSource[];
  sourceIds?: string[];
  projectIds?: string[];
  localities?: string[];
};

export const routingRules = pgTable(
  "routing_rules",
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    position: integer().notNull(),
    active: boolean().notNull().default(true),
    match: jsonb().$type<RoutingMatch>().notNull().default({}),
    strategy: routingStrategy().notNull().default("round_robin"),
    /** People to assign to. With teamId, the team's current members are added at routing time. */
    assigneeIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    teamId: uuid(),
    /** Round-robin cursor, advanced under SELECT ... FOR UPDATE. */
    cursor: integer().notNull().default(0),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("routing_rules_tenant_pos_idx").on(t.tenantId, t.position), tenantIsolation()],
);

export const notifications = pgTable(
  "notifications",
  {
    id: pk(),
    tenantId: tenantId(),
    userId: uuid().notNull(),
    kind: notificationKind().notNull(),
    leadId: uuid().references(() => leads.id, { onDelete: "cascade" }),
    /** Non-PII details (channel, minutes waited). Names are joined at read time, under scope. */
    data: jsonb().$type<Record<string, string | number | null>>().notNull().default({}),
    readAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_idx").on(t.tenantId, t.userId, t.createdAt),
    tenantIsolation(),
  ],
);
