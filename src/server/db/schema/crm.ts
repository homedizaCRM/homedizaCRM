/**
 * CRM core (M2): contacts, leads, pipelines and everything hanging off a lead. Every table is
 * tenant-scoped with RLS (tenantIsolation here, FORCE + tenant FK + grants in 0004_m2_security).
 *
 * PII lives only in *_enc columns (AES-256-GCM via src/server/crypto). Duplicate search uses the
 * blind-index *_hash columns. A full Aadhaar number is never stored.
 */
import { sql } from "drizzle-orm";
import type { LostReason } from "@/lib/winback";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import {
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  type IMPORT_FIELDS,
  LEAD_PURPOSES,
  LEAD_SOURCES,
  POSSESSION_TIMELINES,
  STAGE_CATEGORIES,
  STAGE_TONES,
} from "@/lib/lead-options";
import { projects, propertyType } from "./inventory";

export const pipelineKind = pgEnum("pipeline_kind", ["new_sale", "resale", "rental"]);
export const stageCategory = pgEnum("stage_category", STAGE_CATEGORIES);
/** StatusChip tones: the only colours a stage can take. */
export const stageTone = pgEnum("stage_tone", STAGE_TONES);
export const leadPurpose = pgEnum("lead_purpose", LEAD_PURPOSES);
export const leadSource = pgEnum("lead_source", LEAD_SOURCES);
export const possessionTimeline = pgEnum("possession_timeline", POSSESSION_TIMELINES);
export const consentPurpose = pgEnum("consent_purpose", CONSENT_PURPOSES);
export const consentSource = pgEnum("consent_source", CONSENT_SOURCES);
export const attachmentKind = pgEnum("attachment_kind", ["document", "voice_note"]);
export const activityKind = pgEnum("activity_kind", [
  "created",
  "updated",
  "stage_changed",
  "reassigned",
  "note_added",
  "attachment_added",
  "attachment_removed",
  "merged",
  "imported",
  "contact_updated",
  "inbound",
  "re_enquiry",
  "task_added",
  "task_done",
  "visit_scheduled",
  "visit_updated",
  "call",
  "whatsapp",
  "shared",
  "lease",
  // M24: a campaign email went to this lead.
  "campaign",
  // M26: a quote (cost sheet) was made for this lead.
  "quote",
  // M29: the buyer wrote on WhatsApp.
  "whatsapp_in",
  // M36: a lost lead got another try (reopened, checked in, snoozed or dropped).
  "winback",
  // M38: a friend's referral tied this lead to a referrer.
  "referral",
  // M42: keys handed over, or a snag reported or fixed.
  "possession",
  // M43: a pre-launch EOI recorded, refunded or turned into a booking.
  "eoi",
  "demand",
  "resale",
]);
export const importStatus = pgEnum("import_status", [
  "uploaded",
  "previewed",
  "queued",
  "running",
  "done",
  "failed",
]);
export const importRowStatus = pgEnum("import_row_status", [
  "pending",
  "new",
  "duplicate",
  "invalid",
  "imported",
  "skipped",
  "failed",
]);

export const pipelines = pgTable(
  "pipelines",
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    kind: pipelineKind().notNull().default("new_sale"),
    isDefault: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("pipelines_tenant_idx").on(t.tenantId), tenantIsolation()],
);

export const pipelineStages = pgTable(
  "pipeline_stages",
  {
    id: pk(),
    tenantId: tenantId(),
    pipelineId: uuid()
      .notNull()
      .references(() => pipelines.id, { onDelete: "cascade" }),
    name: text().notNull(),
    position: integer().notNull(),
    category: stageCategory().notNull().default("open"),
    tone: stageTone().notNull().default("sky"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("pipeline_stages_pipeline_idx").on(t.tenantId, t.pipelineId, t.position),
    tenantIsolation(),
  ],
);

/** A person. Visible to a user only through a lead they can see (see policy.contactScope). */
export const contacts = pgTable(
  "contacts",
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    phoneEnc: text(),
    phoneHash: text(),
    altPhoneEnc: text(),
    altPhoneHash: text(),
    emailEnc: text(),
    emailHash: text(),
    panEnc: text(),
    aadhaarLast4: varchar({ length: 4 }),
    language: text(),
    city: text(),
    createdBy: uuid(),
    /** Set when the contact was erased (DPDP) or swept by retention: PII columns are then null. */
    anonymizedAt: timestamp({ withTimezone: true }),
    /** M11: set when this person lists a home with the firm (a landlord or a resale seller). */
    ownerSince: timestamp({ withTimezone: true }),
    /** M8: custom field values keyed by custom_field_defs.key. */
    custom: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("contacts_tenant_phone_hash_idx").on(t.tenantId, t.phoneHash),
    index("contacts_tenant_alt_phone_hash_idx").on(t.tenantId, t.altPhoneHash),
    index("contacts_tenant_email_hash_idx").on(t.tenantId, t.emailHash),
    index("contacts_tenant_name_idx").on(t.tenantId, t.name),
    tenantIsolation(),
  ],
);

/** An enquiry. One contact can have many leads. */
export const leads = pgTable(
  "leads",
  {
    id: pk(),
    tenantId: tenantId(),
    contactId: uuid()
      .notNull()
      .references(() => contacts.id),
    pipelineId: uuid()
      .notNull()
      .references(() => pipelines.id),
    stageId: uuid()
      .notNull()
      .references(() => pipelineStages.id),
    /** null = unassigned (visible only with lead.read.all). */
    ownerId: uuid(),
    /** Who registered it. Channel partners see the leads they registered. */
    createdBy: uuid(),
    source: leadSource().notNull().default("other"),
    subSource: text(),
    budgetMinPaise: bigint({ mode: "bigint" }),
    budgetMaxPaise: bigint({ mode: "bigint" }),
    bhk: integer()
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    propertyTypes: propertyType()
      .array()
      .notNull()
      .default(sql`'{}'::property_type[]`),
    purpose: leadPurpose().notNull().default("buy"),
    localities: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    possessionTimeline: possessionTimeline(),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    firstResponseDueAt: timestamp({ withTimezone: true }),
    firstRespondedAt: timestamp({ withTimezone: true }),
    /** Set when the first-response SLA was breached and alerts went out (once per lead). */
    slaBreachedAt: timestamp({ withTimezone: true }),
    lastActivityAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    stageChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp({ withTimezone: true }),
    lostReason: text(),
    /** M36: the picked reason (LOST_REASONS); `lost_reason` keeps the optional note. */
    lostReasonCode: text().$type<LostReason>(),
    importId: uuid(),
    mergedIntoId: uuid(),
    /** Soft delete. Retention purges deleted and long-closed leads. */
    deletedAt: timestamp({ withTimezone: true }),
    /** M8: custom field values keyed by custom_field_defs.key. */
    custom: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("leads_tenant_owner_idx").on(t.tenantId, t.ownerId),
    index("leads_tenant_stage_idx").on(t.tenantId, t.stageId),
    index("leads_tenant_contact_idx").on(t.tenantId, t.contactId),
    index("leads_tenant_created_idx").on(t.tenantId, t.createdAt),
    index("leads_tags_gin").using("gin", t.tags),
    tenantIsolation(),
  ],
);

export const leadProjects = pgTable(
  "lead_projects",
  {
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.leadId, t.projectId] }), tenantIsolation()],
);

export const notes = pgTable(
  "notes",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    authorId: uuid(),
    body: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("notes_lead_idx").on(t.tenantId, t.leadId, t.createdAt), tenantIsolation()],
);

/** Documents and voice notes. Bytes live in private storage under tenant/<tenantId>/... */
export const attachments = pgTable(
  "attachments",
  {
    id: pk(),
    tenantId: tenantId(),
    entityType: text().notNull(),
    entityId: uuid().notNull(),
    kind: attachmentKind().notNull(),
    /** File names often carry a person's name, so they are encrypted. */
    fileNameEnc: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    durationSec: integer(),
    /** Set when the file is the value of a custom field of type "file" on the entity. */
    fieldKey: text(),
    storageKey: text().notNull(),
    /** M20: a lead document the buyer may open on their portal. */
    sharedWithBuyer: boolean().notNull().default(false),
    uploadedBy: uuid(),
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("attachments_entity_idx").on(t.tenantId, t.entityType, t.entityId),
    tenantIsolation(),
  ],
);

/** Lead timeline. `data` never holds PII. */
export const activities = pgTable(
  "activities",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    actorUserId: uuid(),
    kind: activityKind().notNull(),
    data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("activities_lead_idx").on(t.tenantId, t.leadId, t.createdAt), tenantIsolation()],
);

export const leadMerges = pgTable(
  "lead_merges",
  {
    id: pk(),
    tenantId: tenantId(),
    survivorLeadId: uuid().notNull(),
    mergedLeadId: uuid().notNull(),
    survivorContactId: uuid().notNull(),
    mergedContactId: uuid().notNull(),
    mergedBy: uuid(),
    /** Non-PII summary of what moved (counts, filled fields). */
    summary: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("lead_merges_survivor_idx").on(t.tenantId, t.survivorLeadId), tenantIsolation()],
);

/** DPDP consent records. Every contact has at least one. */
export const consents = pgTable(
  "consents",
  {
    id: pk(),
    tenantId: tenantId(),
    contactId: uuid()
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    purpose: consentPurpose().notNull(),
    source: consentSource().notNull(),
    noticeVersion: integer(),
    grantedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    withdrawnAt: timestamp({ withTimezone: true }),
    /** Reference to the evidence (import id, form id, recorded by), never the raw PII. */
    evidence: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    recordedBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index("consents_contact_idx").on(t.tenantId, t.contactId), tenantIsolation()],
);

export type ImportMapping = Partial<Record<(typeof IMPORT_FIELDS)[number], number>>;
export type ImportDefaults = {
  ownerId: string | null;
  stageId: string;
  source: (typeof leadSource.enumValues)[number];
  consentSource: (typeof consentSource.enumValues)[number];
  consentPurposes: (typeof consentPurpose.enumValues)[number][];
  duplicateMode: "skip" | "add_lead";
};
export type ImportCounts = Partial<Record<(typeof importRowStatus.enumValues)[number], number>>;

export const leadImports = pgTable(
  "lead_imports",
  {
    id: pk(),
    tenantId: tenantId(),
    createdBy: uuid(),
    fileName: text().notNull(),
    status: importStatus().notNull().default("uploaded"),
    /** Header cells of the file (column names, not personal data). */
    headers: jsonb().$type<string[]>().notNull().default([]),
    mapping: jsonb().$type<ImportMapping>(),
    defaults: jsonb().$type<ImportDefaults>(),
    counts: jsonb().$type<ImportCounts>().notNull().default({}),
    totalRows: integer().notNull().default(0),
    error: text(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("lead_imports_tenant_idx").on(t.tenantId, t.createdAt), tenantIsolation()],
);

/** One spreadsheet row. The raw cells are encrypted; retention deletes rows after the import. */
export const leadImportRows = pgTable(
  "lead_import_rows",
  {
    id: pk(),
    tenantId: tenantId(),
    importId: uuid()
      .notNull()
      .references(() => leadImports.id, { onDelete: "cascade" }),
    rowNumber: integer().notNull(),
    dataEnc: text().notNull(),
    phoneHash: text(),
    emailHash: text(),
    status: importRowStatus().notNull().default("pending"),
    /** Error message key (messages/en.json import.errors.*), never cell contents. */
    error: text(),
    matchContactId: uuid(),
    leadId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    index("lead_import_rows_import_idx").on(t.tenantId, t.importId, t.rowNumber),
    tenantIsolation(),
  ],
);
