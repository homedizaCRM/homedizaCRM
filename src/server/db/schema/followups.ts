/**
 * Follow-ups (M4): tasks, site visits (with pickup), WhatsApp templates and messages, calls and
 * saved lead filters. RLS via tenantIsolation here; FORCE, tenant FKs, same-tenant references and
 * grants in 0008_m4_security. PII (pickup address, rendered message text) is stored only encrypted.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { VisitConcern, VisitLike, VisitNextStep, VisitStage } from "@/lib/visit-day";
import {
  CALL_OUTCOMES,
  CALL_STATUSES,
  MESSAGE_STATUSES,
  TASK_KINDS,
  TASK_PRIORITIES,
  TEMPLATE_CATEGORIES,
  TEMPLATE_LANGUAGES,
  VISIT_INTEREST,
  VISIT_STATUSES,
  type TemplateVariable,
} from "@/lib/followup-options";
import type { MediaType, MessageDirection, MessageKind } from "@/lib/whatsapp-inbox";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { leads } from "./crm";

export const taskKind = pgEnum("task_kind", TASK_KINDS);
export const taskPriority = pgEnum("task_priority", TASK_PRIORITIES);
export const visitStatus = pgEnum("visit_status", VISIT_STATUSES);
export const visitInterest = pgEnum("visit_interest", VISIT_INTEREST);
export const callStatus = pgEnum("call_status", CALL_STATUSES);
export const callOutcome = pgEnum("call_outcome", CALL_OUTCOMES);
export const messageStatus = pgEnum("message_status", MESSAGE_STATUSES);
export const templateCategory = pgEnum("template_category", TEMPLATE_CATEGORIES);
export const templateLanguage = pgEnum("template_language", TEMPLATE_LANGUAGES);

export const tasks = pgTable(
  "tasks",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    /** Who does it. Tasks follow the lead scope of their assignee and of the lead. */
    assigneeId: uuid().notNull(),
    createdBy: uuid(),
    kind: taskKind().notNull().default("follow_up"),
    priority: taskPriority().notNull().default("normal"),
    title: text().notNull(),
    dueAt: timestamp({ withTimezone: true }).notNull(),
    doneAt: timestamp({ withTimezone: true }),
    doneBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tasks_assignee_open_idx")
      .on(t.tenantId, t.assigneeId, t.dueAt)
      .where(sql`done_at IS NULL`),
    index("tasks_lead_idx").on(t.tenantId, t.leadId),
    tenantIsolation(),
  ],
);

export const siteVisits = pgTable(
  "site_visits",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    projectId: uuid(),
    /** Phase 2 / M5: the unit shown. Nullable, no screens yet. */
    unitId: uuid(),
    /** The agent who takes the buyer around. */
    agentId: uuid().notNull(),
    createdBy: uuid(),
    scheduledAt: timestamp({ withTimezone: true }).notNull(),
    durationMinutes: integer().notNull().default(60),
    status: visitStatus().notNull().default("scheduled"),
    pickup: boolean().notNull().default(false),
    /** Pickup address (PII): encrypted, cleared PICKUP_RETENTION_DAYS after the visit. */
    pickupAddressEnc: text(),
    pickupAt: timestamp({ withTimezone: true }),
    /** Free text without PII: cab, driver's first name, meeting point. */
    pickupNote: text(),
    interest: visitInterest(),
    feedback: text(),
    rating: smallint(),
    cancelReason: text(),
    completedAt: timestamp({ withTimezone: true }),
    /** M31 visit day: live progress of an open visit (on the way, at the site). */
    stage: text().$type<VisitStage>(),
    startedAt: timestamp({ withTimezone: true }),
    arrivedAt: timestamp({ withTimezone: true }),
    /** Check-in: metres from the project's pin and the phone's accuracy. The position itself is never kept. */
    checkinDistanceM: integer(),
    checkinAccuracyM: integer(),
    /** Checked in without sharing location (or the project has no pin). */
    checkinNoLocation: boolean().notNull().default(false),
    liked: text()
      .array()
      .$type<VisitLike[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    concerns: text()
      .array()
      .$type<VisitConcern[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    nextStep: text().$type<VisitNextStep>(),
    /** The buyer's own rating from the link sent after the visit (once). */
    buyerRating: smallint(),
    buyerComment: text(),
    buyerRatedAt: timestamp({ withTimezone: true }),
    ratingTokenHash: text(),
    ratingTokenEnc: text(),
    ratingExpiresAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("site_visits_rating_token_uq")
      .on(t.tenantId, t.ratingTokenHash)
      .where(sql`rating_token_hash IS NOT NULL`),
    index("site_visits_agent_idx").on(t.tenantId, t.agentId, t.scheduledAt),
    index("site_visits_when_idx").on(t.tenantId, t.scheduledAt),
    index("site_visits_lead_idx").on(t.tenantId, t.leadId),
    tenantIsolation(),
  ],
);

export const messageTemplates = pgTable(
  "message_templates",
  {
    id: pk(),
    tenantId: tenantId(),
    /** Name exactly as approved in WhatsApp Manager, e.g. "visit_confirmation". */
    name: text().notNull(),
    /** What agents see in the picker. */
    label: text().notNull(),
    language: templateLanguage().notNull().default("en"),
    category: templateCategory().notNull().default("utility"),
    /** Body with {{1}}, {{2}} … placeholders; no PII (it is the template, not a message). */
    body: text().notNull(),
    variables: jsonb().$type<TemplateVariable[]>().notNull().default([]),
    active: boolean().notNull().default(true),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("message_templates_name_uq").on(t.tenantId, t.name, t.language),
    tenantIsolation(),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    templateId: uuid(),
    /** Template name at send time, for the timeline (no PII). Null for M29 free replies and buyer messages. */
    templateName: text(),
    /** M29: "out" from the firm, "in" from the buyer. */
    direction: text().$type<MessageDirection>().notNull().default("out"),
    /** M29: template, free text reply, or a buyer's media message. */
    kind: text().$type<MessageKind>().notNull().default("template"),
    /** M29: for kind "media", what it was (image, document…). The file itself is not kept. */
    mediaType: text().$type<MediaType>(),
    channel: text().notNull().default("whatsapp"),
    /** Rendered text and parameters (names, times): encrypted. Phone is read from the contact at send. */
    bodyEnc: text(),
    paramsEnc: text(),
    status: messageStatus().notNull().default("queued"),
    providerMessageId: text(),
    /** Provider error code and title only; never the recipient. */
    error: text(),
    attempts: integer().notNull().default(0),
    sentBy: uuid(),
    /** Optional link to the visit the message confirms. */
    visitId: uuid(),
    createdAt: createdAt(),
    sentAt: timestamp({ withTimezone: true }),
    deliveredAt: timestamp({ withTimezone: true }),
    readAt: timestamp({ withTimezone: true }),
    failedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("messages_provider_id_uq")
      .on(t.tenantId, t.providerMessageId)
      .where(sql`provider_message_id IS NOT NULL`),
    index("messages_lead_idx").on(t.tenantId, t.leadId, t.createdAt),
    tenantIsolation(),
  ],
);

export const calls = pgTable(
  "calls",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    userId: uuid().notNull(),
    /** "bridge" = provider rang the agent then the buyer; "manual" = dialled from the phone. */
    via: text().notNull().default("bridge"),
    provider: text(),
    providerCallId: text(),
    status: callStatus().notNull().default("initiated"),
    outcome: callOutcome(),
    durationSeconds: integer(),
    note: text(),
    /** Phase 2: call recording object key (tenant/<id>/calls/...). Nullable, no screens yet. */
    recordingKey: text(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("calls_provider_id_uq")
      .on(t.tenantId, t.providerCallId)
      .where(sql`provider_call_id IS NOT NULL`),
    index("calls_lead_idx").on(t.tenantId, t.leadId, t.startedAt),
    index("calls_user_idx").on(t.tenantId, t.userId, t.startedAt),
    tenantIsolation(),
  ],
);

/** Saved lead filters. Personal (userId set) or shared with the firm (userId null). */
export const smartLists = pgTable(
  "smart_lists",
  {
    id: pk(),
    tenantId: tenantId(),
    userId: uuid(),
    name: text().notNull(),
    filters: jsonb().$type<Record<string, string>>().notNull().default({}),
    position: integer().notNull().default(0),
    createdBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index("smart_lists_user_idx").on(t.tenantId, t.userId), tenantIsolation()],
);
