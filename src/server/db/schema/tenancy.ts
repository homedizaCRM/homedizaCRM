import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { DEFAULT_REMINDER_SETTINGS, type ReminderSettings } from "@/lib/payment-reminders";
import { DEFAULT_INCENTIVE_PLAN, type IncentivePlan } from "@/lib/targets";

export const tenantKind = pgEnum("tenant_kind", ["broker", "mandate_broker", "developer"]);

export const memberRole = pgEnum("member_role", [
  "owner",
  "admin",
  "sales_manager",
  "sales_agent",
  "telecaller",
  "accounts",
  "channel_partner",
]);

export const memberStatus = pgEnum("member_status", ["active", "disabled"]);

/**
 * A firm. Visible when it is the bound tenant, or (read-only) when the signed-in user is an active
 * member, so the tenant switcher can list a user's firms and nothing else.
 */
export const tenants = pgTable(
  "tenants",
  {
    id: uuid().primaryKey(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    kind: tenantKind().notNull().default("broker"),
    createdAt: createdAt(),
  },
  () => [
    pgPolicy("tenant_isolation", {
      as: "permissive",
      for: "all",
      using: sql`id = app_current_tenant()`,
      withCheck: sql`id = app_current_tenant()`,
    }),
    pgPolicy("member_self_read", {
      as: "permissive",
      for: "select",
      using: sql`id IN (SELECT m.tenant_id FROM memberships m WHERE m.user_id = app_current_user() AND m.status = 'active')`,
    }),
  ],
);

export type RetentionSettings = {
  closedLeadsMonths: number;
  rawInboundPayloadMonths: number;
  callRecordingsMonths: number;
  auditLogMonths: number;
};

export const DEFAULT_RETENTION: RetentionSettings = {
  closedLeadsMonths: 36,
  rawInboundPayloadMonths: 12,
  callRecordingsMonths: 12,
  auditLogMonths: 84,
};

export const tenantSettings = pgTable(
  "tenant_settings",
  {
    tenantId: uuid().primaryKey(),
    legalName: text(),
    gstin: text(),
    /** Two-digit GST state code, e.g. "24" for Gujarat. Decides CGST+SGST vs IGST. */
    stateCode: text().notNull().default("24"),
    city: text().notNull().default("Ahmedabad"),
    address: text(),
    reraAgentNumber: text(),
    /** M7: invoice number prefix, e.g. HDZ in HDZ/2026-27/0001 (1–3 letters or digits). */
    invoicePrefix: text().notNull().default("INV"),
    idleTimeoutMinutes: integer().notNull().default(30),
    /** M32: send members the morning digest email (each member can still switch theirs off). */
    digestEnabled: boolean().notNull().default(true),
    /** M33: members may make private calendar links (switching off stops every link). */
    calendarEnabled: boolean().notNull().default(true),
    /** M35: when the duplicate scan last ran. */
    duplicateScanAt: timestamp({ withTimezone: true }),
    /** M36: lost leads come back on "Worth another try" after this many days. */
    winbackEnabled: boolean().notNull().default(true),
    winbackAfterDays: integer().notNull().default(90),
    winbackSkip: text()
      .array()
      .notNull()
      .default(sql`'{bought_elsewhere,not_interested}'::text[]`),
    /** M38: buyers can refer friends; the reward when a referred lead books. */
    referralEnabled: boolean().notNull().default(true),
    referralRewardKind: text().notNull().default("cash"),
    referralRewardPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`2500000`),
    referralRewardNote: text(),
    retention: jsonb().$type<RetentionSettings>().notNull().default(DEFAULT_RETENTION),
    locale: text().notNull().default("en"),
    /** M3 routing: give a returning buyer to the owner of their earlier lead. */
    routingStickyOwner: boolean().notNull().default(true),
    /** Used when no routing rule matches; null leaves the lead unassigned. */
    routingFallbackOwnerId: uuid(),
    /** First-response SLA in working minutes; the clock runs only inside the workday (IST). */
    firstResponseMinutes: integer().notNull().default(15),
    workdayStartMinute: integer().notNull().default(540),
    workdayEndMinute: integer().notNull().default(1260),
    /** M4 WhatsApp Business Cloud API. Secrets encrypted; the status webhook URL token like M3 sources. */
    waPhoneNumberId: text(),
    waTokenEnc: text(),
    waAppSecretEnc: text(),
    waHookTokenHash: text(),
    waHookTokenEnc: text(),
    /** M4 click-to-call bridge ("none" = dial from the phone where allowed). */
    telProvider: text().notNull().default("none"),
    telAccountSid: text(),
    telSubdomain: text(),
    telApiKeyEnc: text(),
    telApiTokenEnc: text(),
    /** The firm's virtual number shown to buyers (a business number, not personal data). */
    telCallerId: text(),
    telHookTokenHash: text(),
    telHookTokenEnc: text(),
    /** M19: days a channel partner's registration protects their claim on a buyer. */
    partnerProtectionDays: integer().notNull().default(90),
    /** M20: how buyers prove it is them on their portal link. */
    buyerPortalCheck: text().notNull().default("phone_digits"),
    /** M21: automatic payment reminders to buyers (validated by `reminderSettings`). */
    paymentReminders: jsonb()
      .$type<ReminderSettings>()
      .notNull()
      .default(DEFAULT_REMINDER_SETTINGS),
    /** M23: share of brokerage paid to the closing agent, and a bonus for meeting the target. */
    incentivePlan: jsonb().$type<IncentivePlan>().notNull().default(DEFAULT_INCENTIVE_PLAN),
    /** M44 calling queue: minutes between unanswered tries, tries before giving up, quiet days. */
    queueRetryMinutes: integer().notNull().default(120),
    queueMaxTries: integer().notNull().default(3),
    queueQuietDays: integer().notNull().default(7),
    /** M45: days after a construction stage is completed that its installments fall due. */
    demandDueDays: integer().notNull().default(15),
    updatedAt: updatedAt(),
  },
  () => [tenantIsolation()],
);

/** Per-tenant data encryption keys, stored only wrapped by KMS (or the local KEK in dev). */
export const tenantKeys = pgTable(
  "tenant_keys",
  {
    tenantId: tenantId(),
    version: integer().notNull(),
    wrappedDek: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.version] }), tenantIsolation()],
);

export const memberships = pgTable(
  "memberships",
  {
    id: pk(),
    tenantId: tenantId(),
    userId: uuid().notNull(),
    role: memberRole().notNull(),
    status: memberStatus().notNull().default("active"),
    /** Member's email, encrypted with this tenant's key, for member lists without touching identity tables. */
    emailEnc: text(),
    /** M4: the member's own mobile for click-to-call bridging, encrypted. */
    phoneEnc: text(),
    /** M32: the member wants the morning digest by email. */
    digestEmail: boolean().notNull().default(true),
    invitedBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("memberships_tenant_user_uq").on(t.tenantId, t.userId),
    index("memberships_user_idx").on(t.userId),
    tenantIsolation(),
    pgPolicy("member_self_read", {
      as: "permissive",
      for: "select",
      using: sql`user_id = app_current_user()`,
    }),
  ],
);

export const teams = pgTable(
  "teams",
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    managerUserId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("teams_tenant_name_uq").on(t.tenantId, t.name), tenantIsolation()],
);

export const teamMembers = pgTable(
  "team_members",
  {
    tenantId: tenantId(),
    teamId: uuid()
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.userId] }),
    index("team_members_user_idx").on(t.userId),
    tenantIsolation(),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: pk(),
    tenantId: tenantId(),
    emailEnc: text().notNull(),
    emailHash: text().notNull(),
    role: memberRole().notNull(),
    teamId: uuid(),
    tokenHash: text().notNull().unique(),
    invitedBy: uuid().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedBy: uuid(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("invites_tenant_email_idx").on(t.tenantId, t.emailHash), tenantIsolation()],
);

/** Tenant overrides of the default role matrix in src/server/policy/defaults.ts. */
export const roleGrants = pgTable(
  "role_grants",
  {
    tenantId: tenantId(),
    role: memberRole().notNull(),
    permission: text().notNull(),
    granted: boolean().notNull(),
    updatedBy: uuid(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.role, t.permission] }), tenantIsolation()],
);

/** Extra permissions granted to one user ("unless granted more"). */
export const userGrants = pgTable(
  "user_grants",
  {
    tenantId: tenantId(),
    userId: uuid().notNull(),
    permission: text().notNull(),
    grantedBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.permission] }), tenantIsolation()],
);
