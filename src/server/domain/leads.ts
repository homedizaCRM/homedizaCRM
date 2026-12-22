import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import { moveRegistrations, registerBuyer } from "./channel-partners";
import { record, type AuditActor } from "@/server/audit";
import type { TenantContext } from "@/server/context";
import {
  blindIndex,
  decryptOptional,
  encryptField,
  encryptOptional,
  type FieldRef,
} from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import {
  activities,
  attachments,
  consents,
  contacts,
  leadMerges,
  leadProjects,
  leads,
  memberships,
  notes,
  pipelineStages,
  pipelines,
  bookings,
  privacyNotices,
  projects,
  tenantSettings,
  messages,
  waThreads,
  tasks,
  siteVisits,
  calls,
  quotes,
  bookingPapers,
  leases,
  shareLinks,
  inboundLeads,
  notifications,
  channelPartnerRegistrations,
  leadScores,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, canRevealPhone, contactScope, leadScope, type PolicySubject } from "@/server/policy";
import { parseINR } from "@/lib/format";
import { notify } from "./notifications";
import { rescoreLeads } from "./lead-scores";
import { startWorkflows } from "./workflow-events";
import {
  BHK_OPTIONS,
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  LANGUAGES,
  LEAD_PURPOSES,
  LEAD_SOURCES,
  POSSESSION_TIMELINES,
  PROPERTY_TYPES,
  type StageCategory,
  type StageTone,
} from "@/lib/lead-options";
import { formatPhone, maskEmail, maskPhone, normalizeEmail, normalizePhone } from "@/lib/phone";
import { slaDueAt } from "@/lib/sla";
import type { WorkflowTrigger } from "@/lib/workflows";
import { uuidv7 } from "@/lib/uuid";
import { containsAadhaar, freeText, noAadhaar } from "@/lib/validation";

// ---- Field refs (AAD for encryption) ------------------------------------------------------------

export const F = {
  phone: { table: "contacts", column: "phone" },
  altPhone: { table: "contacts", column: "alt_phone" },
  email: { table: "contacts", column: "email" },
  pan: { table: "contacts", column: "pan" },
  attachmentName: { table: "attachments", column: "file_name" },
  importRow: { table: "lead_import_rows", column: "data" },
} satisfies Record<string, FieldRef>;

// ---- Validation -----------------------------------------------------------------------------------

const optionalText = (max: number) =>
  freeText(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const phoneInput = z
  .string()
  .trim()
  .max(24)
  .optional()
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null;
    // "+91…" is unambiguously a phone (Google and Meta send this form); a bare 12-digit value
    // could be an Aadhaar number and is refused.
    if (!v.startsWith("+") && containsAadhaar(v)) {
      ctx.addIssue({ code: "custom", message: "This looks like an Aadhaar number, not a phone." });
      return z.NEVER;
    }
    const e = normalizePhone(v);
    if (!e) {
      ctx.addIssue({ code: "custom", message: "Enter a valid mobile number." });
      return z.NEVER;
    }
    return e;
  });

const emailInput = z
  .string()
  .trim()
  .max(200)
  .optional()
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null;
    const r = z.email().safeParse(v);
    if (!r.success) {
      ctx.addIssue({ code: "custom", message: "Enter a valid email address." });
      return z.NEVER;
    }
    return normalizeEmail(v);
  });

const amountInput = z
  .string()
  .trim()
  .max(30)
  .optional()
  .nullable()
  .transform((v, ctx) => {
    if (!v) return null;
    const p = parseINR(v);
    if (p === null) {
      ctx.addIssue({ code: "custom", message: "Enter an amount like 96 L or 1.2 Cr." });
      return z.NEVER;
    }
    return p;
  });

export const tagInput = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(30)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u, "Tags use letters, numbers, spaces and dashes.");

export const contactFields = z.object({
  name: z.string().trim().min(2, "Enter a name.").max(120).pipe(noAadhaar),
  phone: phoneInput,
  altPhone: phoneInput,
  email: emailInput,
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((v, ctx) => {
      if (!v) return null;
      if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(v)) {
        ctx.addIssue({ code: "custom", message: "PAN looks like ABCDE1234F." });
        return z.NEVER;
      }
      return v;
    }),
  aadhaarLast4: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v, ctx) => {
      if (!v) return null;
      if (!/^\d{4}$/.test(v)) {
        ctx.addIssue({ code: "custom", message: "Only the last 4 digits of Aadhaar." });
        return z.NEVER;
      }
      return v;
    }),
  language: z.enum(LANGUAGES).optional().nullable(),
  city: optionalText(60),
});

export const requirementFields = z.object({
  source: z.enum(LEAD_SOURCES).default("other"),
  subSource: optionalText(80),
  budgetMin: amountInput,
  budgetMax: amountInput,
  purpose: z.enum(LEAD_PURPOSES).default("buy"),
  bhk: z
    .array(z.number().int().min(1).max(BHK_OPTIONS.at(-1)!))
    .max(5)
    .default([]),
  propertyTypes: z.array(z.enum(PROPERTY_TYPES)).max(7).default([]),
  localities: z.array(z.string().trim().min(1).max(60).pipe(noAadhaar)).max(10).default([]),
  possessionTimeline: z.enum(POSSESSION_TIMELINES).optional().nullable(),
  tags: z.array(tagInput).max(15).default([]),
  projectIds: z.array(z.uuid()).max(10).default([]),
});

export function checkBudget(
  v: { budgetMin: bigint | null; budgetMax: bigint | null },
  ctx: z.RefinementCtx,
) {
  if (v.budgetMin !== null && v.budgetMax !== null && v.budgetMin > v.budgetMax)
    ctx.addIssue({
      code: "custom",
      path: ["budgetMax"],
      message: "Maximum budget is below the minimum.",
    });
}

export const createLeadInput = z
  .object({
    contact: contactFields,
    lead: requirementFields.extend({
      stageId: z.uuid().optional().nullable(),
      ownerId: z.uuid().optional().nullable(),
      note: optionalText(2000),
    }),
    consent: z.object({
      source: z.enum(CONSENT_SOURCES),
      purposes: z.array(z.enum(CONSENT_PURPOSES)).min(1).max(3),
      confirmed: z.literal(true, { error: "Confirm the person agreed to be contacted." }),
    }),
    /** Add this enquiry to a contact the user can already see. */
    existingContactId: z.uuid().optional().nullable(),
    /** Create a separate contact even though the phone or email matches one. */
    allowDuplicate: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (!v.existingContactId && !v.contact.phone && !v.contact.email)
      ctx.addIssue({
        code: "custom",
        path: ["contact", "phone"],
        message: "Add a phone or email.",
      });
    checkBudget(v.lead, ctx);
  });
export type CreateLeadInput = z.output<typeof createLeadInput>;

// ---- Serialisers (masking happens here, on the server) -------------------------------------------

export type PhoneView = { display: string; masked: boolean; tel: string | null; wa: string | null };

export function phoneView(s: PolicySubject, e164: string | null): PhoneView | null {
  if (!e164) return null;
  if (!canRevealPhone(s)) return { display: maskPhone(e164), masked: true, tel: null, wa: null };
  return {
    display: formatPhone(e164),
    masked: false,
    tel: e164,
    wa: e164.replace(/^\+/, ""),
  };
}

export type ContactView = {
  id: string;
  name: string;
  phone: PhoneView | null;
  altPhone: PhoneView | null;
  email: { display: string; masked: boolean } | null;
  panMasked: string | null;
  aadhaarLast4: string | null;
  language: string | null;
  city: string | null;
  anonymized: boolean;
};

type ContactRow = typeof contacts.$inferSelect;

export async function serializeContact(
  tx: Tx,
  ctx: TenantContext,
  c: ContactRow,
): Promise<ContactView> {
  const [phone, altPhone, email, pan] = await Promise.all([
    decryptOptional(tx, ctx.tenantId, F.phone, c.phoneEnc),
    decryptOptional(tx, ctx.tenantId, F.altPhone, c.altPhoneEnc),
    decryptOptional(tx, ctx.tenantId, F.email, c.emailEnc),
    decryptOptional(tx, ctx.tenantId, F.pan, c.panEnc),
  ]);
  const reveal = canRevealPhone(ctx);
  return {
    id: c.id,
    name: c.name,
    phone: phoneView(ctx, phone),
    altPhone: phoneView(ctx, altPhone),
    email: email ? { display: reveal ? email : maskEmail(email), masked: !reveal } : null,
    panMasked: pan ? `XXXXXX${pan.slice(-4)}` : null,
    aadhaarLast4: c.aadhaarLast4,
    language: c.language,
    city: c.city,
    anonymized: c.anonymizedAt !== null,
  };
}

/** Masked phone for lists and audit diffs. Never the full number. */
export async function maskedPhoneOf(tx: Tx, tenantId: string, enc: string | null) {
  const p = await decryptOptional(tx, tenantId, F.phone, enc);
  return p ? maskPhone(p) : null;
}

// ---- Pipelines ------------------------------------------------------------------------------------

export const DEFAULT_STAGES: { name: string; category: StageCategory; tone: StageTone }[] = [
  { name: "New", category: "open", tone: "sky" },
  { name: "Contacted", category: "open", tone: "amber" },
  { name: "Qualified", category: "open", tone: "orange" },
  { name: "Site visit", category: "open", tone: "violet" },
  { name: "Negotiation", category: "open", tone: "amber" },
  { name: "Won", category: "won", tone: "emerald" },
  { name: "Lost", category: "lost", tone: "rose" },
];

export type StageRow = typeof pipelineStages.$inferSelect;

/** The firm's default sales pipeline, created on first use. */
export async function ensureDefaultPipeline(
  tx: Tx,
  tenantId: string,
): Promise<{ id: string; stages: StageRow[] }> {
  let p = (
    await tx
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(eq(pipelines.isDefault, true))
      .limit(1)
  )[0];
  if (!p) {
    const id = uuidv7();
    const inserted = await tx
      .insert(pipelines)
      .values({ id, tenantId, name: "Sales", kind: "new_sale", isDefault: true })
      .onConflictDoNothing()
      .returning({ id: pipelines.id });
    if (inserted[0]) {
      await tx.insert(pipelineStages).values(
        DEFAULT_STAGES.map((s, i) => ({
          id: uuidv7(),
          tenantId,
          pipelineId: id,
          position: i,
          ...s,
        })),
      );
      p = inserted[0];
    } else {
      p = (
        await tx
          .select({ id: pipelines.id })
          .from(pipelines)
          .where(eq(pipelines.isDefault, true))
          .limit(1)
      )[0]!;
    }
  }
  const stages = await tx
    .select()
    .from(pipelineStages)
    .where(eq(pipelineStages.pipelineId, p.id))
    .orderBy(asc(pipelineStages.position));
  return { id: p.id, stages };
}

export async function stageOf(tx: Tx, stageId: string): Promise<StageRow> {
  const s = (
    await tx.select().from(pipelineStages).where(eq(pipelineStages.id, stageId)).limit(1)
  )[0];
  if (!s) throw new ValidationError("Pick a stage.", { stageId: ["Pick a stage."] });
  return s;
}

// ---- Members ----------------------------------------------------------------------------------------

/** The user must be an active member of this firm (RLS keeps the lookup inside it). */
export async function assertActiveMember(tx: Tx, userId: string, field = "ownerId") {
  const m = (
    await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.status, "active")))
      .limit(1)
  )[0];
  if (!m) throw new ValidationError("Pick someone in your firm.", { [field]: ["Pick someone."] });
}

// ---- Visibility -------------------------------------------------------------------------------------

export const leadVisible = (ctx: PolicySubject) =>
  leadScope(ctx, {
    ownerId: leads.ownerId,
    createdBy: leads.createdBy,
    deletedAt: leads.deletedAt,
  });

/** Fetch a lead the user may see, or 404. Never reveals whether an out-of-scope lead exists. */
export async function getVisibleLead(tx: Tx, ctx: PolicySubject, leadId: string) {
  const l = (
    await tx
      .select()
      .from(leads)
      .where(and(eq(leads.id, leadId), leadVisible(ctx)))
      .limit(1)
  )[0];
  if (!l) throw new NotFoundError();
  return l;
}

export async function getVisibleContact(tx: Tx, ctx: PolicySubject, contactId: string) {
  const c = (
    await tx
      .select()
      .from(contacts)
      .where(and(eq(contacts.id, contactId), contactScope(ctx, contacts.id)))
      .limit(1)
  )[0];
  if (!c) throw new NotFoundError();
  return c;
}

// ---- Duplicates -------------------------------------------------------------------------------------

export function contactHashes(
  tenantId: string,
  v: { phone?: string | null; altPhone?: string | null; email?: string | null },
) {
  const phones = [v.phone, v.altPhone].filter((p): p is string => !!p);
  return {
    phoneHashes: phones.map((p) => blindIndex(tenantId, "phone", p)),
    emailHash: v.email ? blindIndex(tenantId, "email", normalizeEmail(v.email)) : null,
  };
}

/** Contacts in this firm sharing any phone or email hash (firm-wide, not scope-limited). */
export async function findDuplicateContacts(
  tx: Tx,
  h: { phoneHashes: string[]; emailHash: string | null },
  excludeContactId?: string,
): Promise<string[]> {
  const conds = [];
  if (h.phoneHashes.length) {
    conds.push(inArray(contacts.phoneHash, h.phoneHashes));
    conds.push(inArray(contacts.altPhoneHash, h.phoneHashes));
  }
  if (h.emailHash) conds.push(eq(contacts.emailHash, h.emailHash));
  if (!conds.length) return [];
  const rows = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        or(...conds),
        isNull(contacts.anonymizedAt),
        excludeContactId ? ne(contacts.id, excludeContactId) : undefined,
      ),
    )
    .limit(20);
  return rows.map((r) => r.id);
}

export type DuplicateMatch = {
  contactId: string;
  leadId: string | null;
  name: string;
  stageName: string | null;
  ownerName: string | null;
};

/** Of the duplicate contacts, what this user may see. Others are only counted. */
export async function describeDuplicates(
  tx: Tx,
  ctx: PolicySubject,
  contactIds: string[],
): Promise<{ visible: DuplicateMatch[]; hidden: number }> {
  if (!contactIds.length) return { visible: [], hidden: 0 };
  const rows = await tx.execute<{
    contact_id: string;
    lead_id: string | null;
    name: string;
    stage_name: string | null;
    owner_name: string | null;
  }>(sql`
    SELECT c.id AS contact_id, l.id AS lead_id, c.name, s.name AS stage_name, u.name AS owner_name
    FROM contacts c
    LEFT JOIN LATERAL (
      SELECT * FROM leads WHERE leads.contact_id = c.id AND ${leadVisible(ctx)}
      ORDER BY leads.created_at DESC LIMIT 1
    ) l ON true
    LEFT JOIN pipeline_stages s ON s.id = l.stage_id
    LEFT JOIN users u ON u.id = l.owner_id
    WHERE c.id IN (${sql.join(
      contactIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
  `);
  const visible: DuplicateMatch[] = [];
  let hidden = 0;
  for (const r of rows.rows) {
    if (r.lead_id || can(ctx, "lead.read.all")) {
      visible.push({
        contactId: r.contact_id,
        leadId: r.lead_id,
        name: r.name,
        stageName: r.stage_name,
        ownerName: r.owner_name,
      });
    } else hidden++;
  }
  return { visible, hidden };
}

// ---- Timeline -----------------------------------------------------------------------------------------

/** Timeline events that change a lead's score (bulk ones, like imports and campaigns, wait for the sweep). */
const SCORE_KINDS = new Set<string>([
  "created",
  "inbound",
  "re_enquiry",
  "stage_changed",
  "updated",
  "merged",
  "call",
  "visit_scheduled",
  "visit_updated",
  "whatsapp",
  "quote",
]);

export async function addActivity(
  tx: Tx,
  tenantId: string,
  leadId: string,
  actorUserId: string | null,
  kind: (typeof activities.$inferInsert)["kind"],
  data: Record<string, unknown> = {},
  /** false for touches that reached nobody (an unanswered call). */
  countsAsResponse = true,
  /** M24: false for a broadcast (a campaign), which must not make a quiet lead look active. */
  touch = true,
) {
  await tx.insert(activities).values({ id: uuidv7(), tenantId, leadId, actorUserId, kind, data });
  if (touch) await tx.update(leads).set({ lastActivityAt: new Date() }).where(eq(leads.id, leadId));
  // M16: the firm's workflows start from these timeline events (imports start none, by design).
  // M27: events that say something about the buyer's intent re-score the lead at once.
  if (SCORE_KINDS.has(kind)) await rescoreLeads(tx, tenantId, [leadId]);
  const trigger = workflowTriggerFor(kind, data);
  if (trigger) await startWorkflows(tx, tenantId, leadId, trigger);
  // The owner's first touch stops the first-response clock.
  if (actorUserId && countsAsResponse && RESPONSE_KINDS.has(kind))
    await tx
      .update(leads)
      .set({ firstRespondedAt: new Date() })
      .where(
        and(eq(leads.id, leadId), eq(leads.ownerId, actorUserId), isNull(leads.firstRespondedAt)),
      );
}

function workflowTriggerFor(kind: string, data: Record<string, unknown>): WorkflowTrigger | null {
  // Changes a workflow made start no workflows, so two rules can never feed each other.
  if (data.automated === true) return null;
  if (kind === "created" || kind === "inbound") return "lead_created";
  if (kind === "stage_changed") return "stage_changed";
  if (kind === "visit_updated" && data.status === "done") return "visit_done";
  if (kind === "visit_updated" && data.status === "no_show") return "visit_no_show";
  return null;
}

const RESPONSE_KINDS = new Set<string>([
  "note_added",
  "stage_changed",
  "contact_updated",
  "attachment_added",
  "updated",
  "call",
  "whatsapp",
  "visit_scheduled",
  "task_done",
]);

/** When a first response is due for a lead that gets an owner now (firm SLA, IST workday). */
export async function firstResponseDue(tx: Tx, from = new Date()): Promise<Date> {
  const s = (await tx.select().from(tenantSettings).limit(1))[0];
  return slaDueAt(from, s?.firstResponseMinutes ?? 15, {
    startMinute: s?.workdayStartMinute ?? 540,
    endMinute: s?.workdayEndMinute ?? 1260,
  });
}

// ---- Create ------------------------------------------------------------------------------------------

async function currentNoticeVersion(tx: Tx): Promise<number | null> {
  const n = (
    await tx
      .select({ version: privacyNotices.version })
      .from(privacyNotices)
      .where(isNotNull(privacyNotices.publishedAt))
      .orderBy(desc(privacyNotices.version))
      .limit(1)
  )[0];
  return n?.version ?? null;
}

export async function insertContact(
  tx: Tx,
  tenantId: string,
  createdBy: string | null,
  c: z.output<typeof contactFields>,
): Promise<string> {
  const id = uuidv7();
  const h = contactHashes(tenantId, c);
  await tx.insert(contacts).values({
    id,
    tenantId,
    name: c.name,
    phoneEnc: await encryptOptional(tx, tenantId, F.phone, c.phone),
    phoneHash: c.phone ? h.phoneHashes[0] : null,
    altPhoneEnc: await encryptOptional(tx, tenantId, F.altPhone, c.altPhone),
    altPhoneHash: c.altPhone ? blindIndex(tenantId, "phone", c.altPhone) : null,
    emailEnc: await encryptOptional(tx, tenantId, F.email, c.email),
    emailHash: h.emailHash,
    panEnc: await encryptOptional(tx, tenantId, F.pan, c.pan),
    aadhaarLast4: c.aadhaarLast4,
    language: c.language ?? null,
    city: c.city,
    createdBy,
  });
  return id;
}

export async function recordConsents(
  tx: Tx,
  tenantId: string,
  contactId: string,
  recordedBy: string | null,
  c: {
    source: (typeof CONSENT_SOURCES)[number];
    purposes: readonly (typeof CONSENT_PURPOSES)[number][];
  },
  evidence: Record<string, unknown>,
) {
  const noticeVersion = await currentNoticeVersion(tx);
  await tx.insert(consents).values(
    c.purposes.map((purpose) => ({
      id: uuidv7(),
      tenantId,
      contactId,
      purpose,
      source: c.source,
      noticeVersion,
      evidence,
      recordedBy,
    })),
  );
}

async function validProjectIds(tx: Tx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(inArray(projects.id, [...new Set(ids)]));
  if (rows.length !== new Set(ids).size)
    throw new ValidationError("Some projects were not found.", {
      "lead.projectIds": ["Pick projects from the list."],
    });
  return rows.map((r) => r.id);
}

export type CreateLeadResult =
  | { status: "created"; leadId: string; contactId: string }
  | { status: "duplicate"; matches: DuplicateMatch[]; hidden: number };

/** Masked, PII-free summary of a lead for audit diffs. */
export function leadAuditView(l: {
  source: string;
  stageId: string;
  ownerId: string | null;
  budgetMinPaise: bigint | null;
  budgetMaxPaise: bigint | null;
  purpose: string;
  bhk: number[];
  tags: string[];
  localities: string[];
}) {
  return {
    source: l.source,
    stageId: l.stageId,
    ownerId: l.ownerId,
    budgetMinPaise: l.budgetMinPaise,
    budgetMaxPaise: l.budgetMaxPaise,
    purpose: l.purpose,
    bhk: l.bhk,
    tags: l.tags,
    localities: l.localities,
  };
}

export async function createLead(
  tx: Tx,
  ctx: TenantContext,
  actor: AuditActor,
  input: CreateLeadInput,
  opts: { asPartner: boolean },
): Promise<CreateLeadResult> {
  const pipeline = await ensureDefaultPipeline(tx, ctx.tenantId);
  const firstOpen = pipeline.stages.find((s) => s.category === "open") ?? pipeline.stages[0]!;
  const stage =
    !opts.asPartner && input.lead.stageId ? await stageOf(tx, input.lead.stageId) : firstOpen;

  // Owner: partners register unassigned leads; staff assign themselves unless they may reassign.
  let ownerId: string | null = opts.asPartner ? null : ctx.userId;
  if (!opts.asPartner && input.lead.ownerId && input.lead.ownerId !== ctx.userId) {
    if (!can(ctx, "lead.reassign"))
      throw new ValidationError("You can only add leads for yourself.", {
        "lead.ownerId": ["You can only add leads for yourself."],
      });
    await assertActiveMember(tx, input.lead.ownerId, "lead.ownerId");
    ownerId = input.lead.ownerId;
  }

  let contactId: string;
  if (input.existingContactId && !opts.asPartner) {
    contactId = (await getVisibleContact(tx, ctx, input.existingContactId)).id;
  } else {
    const dupes = await findDuplicateContacts(tx, contactHashes(ctx.tenantId, input.contact));
    if (dupes.length && opts.asPartner)
      throw new ValidationError("This buyer is already registered with the firm.", {
        "contact.phone": ["Already registered."],
      });
    if (dupes.length && !input.allowDuplicate) {
      const d = await describeDuplicates(tx, ctx, dupes);
      return { status: "duplicate", matches: d.visible, hidden: d.hidden };
    }
    contactId = await insertContact(tx, ctx.tenantId, ctx.userId, input.contact);
    await recordConsents(tx, ctx.tenantId, contactId, ctx.userId, input.consent, {
      recordedBy: ctx.userId,
      via: opts.asPartner ? "partner_registration" : "lead_form",
    });
    await record(tx, actor, {
      action: "contact.create",
      entityType: "contact",
      entityId: contactId,
      after: {
        name: input.contact.name,
        phone: input.contact.phone ? maskPhone(input.contact.phone) : null,
        email: input.contact.email ? maskEmail(input.contact.email) : null,
        consent: input.consent.purposes,
        consentSource: input.consent.source,
      },
    });
  }

  const projectIds = await validProjectIds(tx, input.lead.projectIds);
  const leadId = uuidv7();
  const values = {
    id: leadId,
    tenantId: ctx.tenantId,
    contactId,
    pipelineId: stage.pipelineId,
    stageId: stage.id,
    ownerId,
    createdBy: ctx.userId,
    source: opts.asPartner ? ("channel_partner" as const) : input.lead.source,
    subSource: input.lead.subSource,
    budgetMinPaise: input.lead.budgetMin,
    budgetMaxPaise: input.lead.budgetMax,
    purpose: input.lead.purpose,
    bhk: [...new Set(input.lead.bhk)],
    propertyTypes: [...new Set(input.lead.propertyTypes)],
    localities: input.lead.localities,
    possessionTimeline: input.lead.possessionTimeline ?? null,
    tags: [...new Set(input.lead.tags)],
    closedAt: stage.category === "open" ? null : new Date(),
    // Added by the person who will work it: they have already spoken to the buyer.
    firstRespondedAt: ownerId && ownerId === ctx.userId ? new Date() : null,
    firstResponseDueAt: ownerId && ownerId === ctx.userId ? null : await firstResponseDue(tx),
  };
  await tx.insert(leads).values(values);
  if (projectIds.length)
    await tx
      .insert(leadProjects)
      .values(projectIds.map((projectId) => ({ tenantId: ctx.tenantId, leadId, projectId })));
  await addActivity(tx, ctx.tenantId, leadId, ctx.userId, "created", {
    stage: stage.name,
    source: values.source,
  });
  if (input.lead.note) {
    await tx.insert(notes).values({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      leadId,
      authorId: ctx.userId,
      body: input.lead.note,
    });
  }
  await record(tx, actor, {
    action: "lead.create",
    entityType: "lead",
    entityId: leadId,
    after: { contactId, ...leadAuditView(values), projectIds },
  });
  // M19: a partner's registration protects their claim on this buyer.
  if (opts.asPartner)
    await registerBuyer(tx, ctx.tenantId, actor, { leadId, contactId, partnerUserId: ctx.userId });
  if (ownerId && ownerId !== ctx.userId)
    await notify(tx, ctx.tenantId, [ownerId], "lead_assigned", leadId, { by: "manual" });
  return { status: "created", leadId, contactId };
}

// ---- Merge -------------------------------------------------------------------------------------------

/** The database column name (the schema uses camelCase keys over snake_case columns). */
const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Point a table's rows from the merged lead to the survivor; returns how many moved. */
async function moveLeadRows(
  tx: Tx,
  table: PgTable,
  column: AnyPgColumn,
  survivorId: string,
  mergedId: string,
): Promise<number> {
  const r = await tx.execute<{ n: number }>(sql`
    WITH moved AS (
      UPDATE ${table} SET ${sql.identifier(snake(column.name))} = ${survivorId}::uuid
      WHERE ${column} = ${mergedId}::uuid RETURNING 1
    ) SELECT count(*)::int AS n FROM moved`);
  return r.rows[0]?.n ?? 0;
}

/** M29: one chat per lead. The merged lead's chat moves over, or folds into the survivor's. */
async function mergeThreads(tx: Tx, survivorId: string, mergedId: string) {
  const [from] = await tx.select().from(waThreads).where(eq(waThreads.leadId, mergedId));
  if (!from) return;
  const [to] = await tx.select().from(waThreads).where(eq(waThreads.leadId, survivorId));
  if (!to) {
    await tx.update(waThreads).set({ leadId: survivorId }).where(eq(waThreads.id, from.id));
    return;
  }
  const newer = from.lastMessageAt > to.lastMessageAt ? from : to;
  const lastIn = [from.lastInboundAt, to.lastInboundAt]
    .filter((d): d is Date => !!d)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const unread = from.unread + to.unread;
  await tx.delete(waThreads).where(eq(waThreads.id, from.id));
  await tx
    .update(waThreads)
    .set({
      lastMessageAt: newer.lastMessageAt,
      lastDirection: newer.lastDirection,
      previewEnc: newer.previewEnc,
      lastInboundAt: lastIn ?? null,
      unread,
      ...(unread > 0 || !from.doneAt || !to.doneAt ? { doneAt: null, doneBy: null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(waThreads.id, to.id));
}

/**
 * Merge `mergedId` into `survivorId`. Notes, timeline, documents and interested projects move to
 * the survivor; empty requirement fields are filled; list fields are united. When the contacts
 * differ, the other contact's leads and consents move over, any missing phone or email is kept as
 * the survivor's alternate, and the other contact is removed. The merged lead is soft-deleted with
 * merged_into_id set, so history can always be traced.
 */
export async function mergeLeads(
  tx: Tx,
  ctx: TenantContext,
  actor: AuditActor,
  survivorId: string,
  mergedId: string,
) {
  if (survivorId === mergedId) throw new ValidationError("Pick two different leads.");
  const survivor = await getVisibleLead(tx, ctx, survivorId);
  const merged = await getVisibleLead(tx, ctx, mergedId);

  const moved = {
    notes: (
      await tx
        .update(notes)
        .set({ leadId: survivor.id })
        .where(eq(notes.leadId, merged.id))
        .returning({ id: notes.id })
    ).length,
    activities: (
      await tx
        .update(activities)
        .set({ leadId: survivor.id })
        .where(eq(activities.leadId, merged.id))
        .returning({ id: activities.id })
    ).length,
    attachments: (
      await tx
        .update(attachments)
        .set({ entityId: survivor.id })
        .where(and(eq(attachments.entityType, "lead"), eq(attachments.entityId, merged.id)))
        .returning({ id: attachments.id })
    ).length,
    // Bookings back invoices, so they follow the buyer to the surviving lead.
    bookings: (
      await tx
        .update(bookings)
        .set({ leadId: survivor.id })
        .where(eq(bookings.leadId, merged.id))
        .returning({ id: bookings.id })
    ).length,
    // M29: the WhatsApp conversation follows the buyer, so no chat is lost with the merged lead.
    messages: (
      await tx
        .update(messages)
        .set({ leadId: survivor.id })
        .where(eq(messages.leadId, merged.id))
        .returning({ id: messages.id })
    ).length,
    // M35: everything else that belongs to the buyer follows too, so nothing stays on a deleted lead.
    tasks: await moveLeadRows(tx, tasks, tasks.leadId, survivor.id, merged.id),
    visits: await moveLeadRows(tx, siteVisits, siteVisits.leadId, survivor.id, merged.id),
    calls: await moveLeadRows(tx, calls, calls.leadId, survivor.id, merged.id),
    quotes: await moveLeadRows(tx, quotes, quotes.leadId, survivor.id, merged.id),
    papers: await moveLeadRows(tx, bookingPapers, bookingPapers.leadId, survivor.id, merged.id),
    leases: await moveLeadRows(tx, leases, leases.leadId, survivor.id, merged.id),
    shareLinks: await moveLeadRows(tx, shareLinks, shareLinks.leadId, survivor.id, merged.id),
    enquiries: await moveLeadRows(tx, inboundLeads, inboundLeads.leadId, survivor.id, merged.id),
  };
  await moveLeadRows(tx, notifications, notifications.leadId, survivor.id, merged.id);
  // A partner registration is one per lead: it moves only when the survivor has none.
  const [survivorReg] = await tx
    .select({ id: channelPartnerRegistrations.id })
    .from(channelPartnerRegistrations)
    .where(eq(channelPartnerRegistrations.leadId, survivor.id))
    .limit(1);
  if (!survivorReg)
    await tx
      .update(channelPartnerRegistrations)
      .set({ leadId: survivor.id })
      .where(eq(channelPartnerRegistrations.leadId, merged.id));
  await tx.delete(leadScores).where(eq(leadScores.leadId, merged.id));
  await mergeThreads(tx, survivor.id, merged.id);
  const mergedProjects = await tx
    .select({ projectId: leadProjects.projectId })
    .from(leadProjects)
    .where(eq(leadProjects.leadId, merged.id));
  if (mergedProjects.length) {
    await tx
      .insert(leadProjects)
      .values(
        mergedProjects.map((p) => ({
          tenantId: ctx.tenantId,
          leadId: survivor.id,
          projectId: p.projectId,
        })),
      )
      .onConflictDoNothing();
  }
  await tx.delete(leadProjects).where(eq(leadProjects.leadId, merged.id));

  const union = <T>(a: T[], b: T[]) => [...new Set([...a, ...b])];
  const filled: string[] = [];
  const pick = <K extends keyof typeof survivor>(k: K) => {
    if (survivor[k] == null && merged[k] != null) {
      filled.push(String(k));
      return merged[k];
    }
    return survivor[k];
  };
  const patch = {
    bhk: union(survivor.bhk, merged.bhk),
    propertyTypes: union(survivor.propertyTypes, merged.propertyTypes),
    localities: union(survivor.localities, merged.localities).slice(0, 20),
    tags: union(survivor.tags, merged.tags).slice(0, 30),
    budgetMinPaise: pick("budgetMinPaise"),
    budgetMaxPaise: pick("budgetMaxPaise"),
    subSource: pick("subSource"),
    possessionTimeline: pick("possessionTimeline"),
    firstRespondedAt: pick("firstRespondedAt"),
  };
  await tx.update(leads).set(patch).where(eq(leads.id, survivor.id));

  // Contacts
  let contactMerged = false;
  if (survivor.contactId !== merged.contactId) {
    contactMerged = true;
    const sc = (await tx.select().from(contacts).where(eq(contacts.id, survivor.contactId)))[0]!;
    const mc = (await tx.select().from(contacts).where(eq(contacts.id, merged.contactId)))[0]!;
    const cpatch: Partial<typeof contacts.$inferInsert> = {};
    // Keep every distinct phone: fill the survivor's primary, then alternate.
    const scHashes = new Set([sc.phoneHash, sc.altPhoneHash].filter(Boolean));
    const extra = [
      { enc: mc.phoneEnc, hash: mc.phoneHash, ref: F.phone },
      { enc: mc.altPhoneEnc, hash: mc.altPhoneHash, ref: F.altPhone },
    ].filter((p) => p.enc && p.hash && !scHashes.has(p.hash));
    for (const p of extra) {
      const plain = await decryptOptional(tx, ctx.tenantId, p.ref, p.enc);
      if (!plain) continue;
      if (!sc.phoneEnc && !cpatch.phoneEnc) {
        cpatch.phoneEnc = await encryptField(tx, ctx.tenantId, F.phone, plain);
        cpatch.phoneHash = p.hash;
      } else if (!sc.altPhoneEnc && !cpatch.altPhoneEnc) {
        cpatch.altPhoneEnc = await encryptField(tx, ctx.tenantId, F.altPhone, plain);
        cpatch.altPhoneHash = p.hash;
      }
    }
    // Email and PAN use the same table and column on both contacts, so the ciphertext (and its
    // AAD) stays valid as is. Phones may move between phone and alt_phone, so they are re-encrypted.
    if (!sc.emailEnc && mc.emailEnc) {
      cpatch.emailEnc = mc.emailEnc;
      cpatch.emailHash = mc.emailHash;
    }
    if (!sc.panEnc && mc.panEnc) cpatch.panEnc = mc.panEnc;
    if (!sc.aadhaarLast4 && mc.aadhaarLast4) cpatch.aadhaarLast4 = mc.aadhaarLast4;
    if (!sc.language && mc.language) cpatch.language = mc.language;
    if (!sc.city && mc.city) cpatch.city = mc.city;
    if (Object.keys(cpatch).length)
      await tx.update(contacts).set(cpatch).where(eq(contacts.id, sc.id));
    await tx.update(consents).set({ contactId: sc.id }).where(eq(consents.contactId, mc.id));
    await moveRegistrations(tx, mc.id, sc.id);
    await tx
      .update(leads)
      .set({ contactId: sc.id })
      .where(and(eq(leads.contactId, mc.id), ne(leads.id, merged.id)));
  }

  await tx
    .update(leads)
    .set({
      mergedIntoId: survivor.id,
      deletedAt: new Date(),
      contactId: survivor.contactId,
    })
    .where(eq(leads.id, merged.id));
  if (contactMerged) {
    // Nothing references the old contact now; remove it so its PII does not linger.
    await tx.delete(contacts).where(eq(contacts.id, merged.contactId));
  }

  const summary = { moved, filled, contactMerged, projects: mergedProjects.length };
  await tx.insert(leadMerges).values({
    id: uuidv7(),
    tenantId: ctx.tenantId,
    survivorLeadId: survivor.id,
    mergedLeadId: merged.id,
    survivorContactId: survivor.contactId,
    mergedContactId: merged.contactId,
    mergedBy: ctx.userId,
    summary,
  });
  await addActivity(tx, ctx.tenantId, survivor.id, ctx.userId, "merged", {
    mergedLeadId: merged.id,
    ...summary,
  });
  await record(tx, actor, {
    action: "lead.merge",
    entityType: "lead",
    entityId: survivor.id,
    before: { mergedLeadId: merged.id, mergedContactId: merged.contactId },
    after: summary,
  });
  return { survivorId: survivor.id };
}

// ---- Reassign ----------------------------------------------------------------------------------------

export async function reassignLeads(
  tx: Tx,
  ctx: TenantContext,
  actor: AuditActor,
  leadIds: string[],
  ownerId: string,
) {
  await assertActiveMember(tx, ownerId);
  const ids = [...new Set(leadIds)];
  const rows = await tx
    .select({ id: leads.id, ownerId: leads.ownerId, respondedAt: leads.firstRespondedAt })
    .from(leads)
    .where(and(inArray(leads.id, ids), leadVisible(ctx)));
  if (rows.length !== ids.length) throw new NotFoundError();
  const changed = rows.filter((r) => r.ownerId !== ownerId);
  if (!changed.length) return { changed: 0 };
  await tx
    .update(leads)
    .set({ ownerId })
    .where(
      inArray(
        leads.id,
        changed.map((r) => r.id),
      ),
    );
  // Leads nobody has answered yet: the new owner gets a fresh first-response clock.
  const waiting = changed.filter((r) => !r.respondedAt).map((r) => r.id);
  if (waiting.length)
    await tx
      .update(leads)
      .set({ firstResponseDueAt: await firstResponseDue(tx), slaBreachedAt: null })
      .where(inArray(leads.id, waiting));
  if (ownerId !== ctx.userId)
    for (const r of changed)
      await notify(tx, ctx.tenantId, [ownerId], "lead_assigned", r.id, { by: "reassign" });
  for (const r of changed) {
    await addActivity(tx, ctx.tenantId, r.id, ctx.userId, "reassigned", {
      from: r.ownerId,
      to: ownerId,
    });
    await record(tx, actor, {
      action: "lead.reassign",
      entityType: "lead",
      entityId: r.id,
      before: { ownerId: r.ownerId },
      after: { ownerId, bulk: ids.length > 1 },
    });
  }
  return { changed: changed.length };
}
