import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import { blindIndex, decryptField, decryptOptional } from "@/server/crypto";
import {
  bookings,
  activities,
  smartLists,
  leadScores,
  attachments,
  consents,
  contacts,
  leadImports,
  leadProjects,
  leads,
  memberships,
  notes,
  pipelineStages,
  pipelines,
  projects,
  users,
} from "@/server/db/schema";
import { visibleBooking } from "@/server/domain/bookings";
import { getImport, previewRows, sampleRows } from "@/server/domain/imports";
import {
  contactHashes,
  describeDuplicates,
  ensureDefaultPipeline,
  F,
  getVisibleLead,
  leadVisible,
  phoneView,
  serializeContact,
  type ContactView,
  type PhoneView,
} from "@/server/domain/leads";
import { defineQuery } from "@/server/ops/define";
import { NotFoundError } from "@/server/ops/errors";
import { overdueByLead, smartListsFor } from "./followups";
import { SCORE_BANDS } from "@/lib/lead-score";
import type { TenantContext } from "@/server/context";
import type { Tx } from "@/server/db/client";
import { can, canCreateLead, canRevealPhone, isPartnerOnly, canExport } from "@/server/policy";
import { mapSeq } from "@/lib/async";
import { FOLLOWUP_FILTERS, type FollowupFilter } from "@/lib/followup-options";
import { istDayStart } from "@/lib/ist";
import { LEAD_SOURCES } from "@/lib/lead-options";
import { normalizePhone } from "@/lib/phone";

export const PAGE_SIZE = 50;

async function memberOptions(tx: Tx) {
  return tx
    .select({ userId: memberships.userId, name: users.name, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.status, "active"))
    .orderBy(asc(users.name));
}

async function stageOptions(tx: Tx, tenantId: string) {
  const p = await ensureDefaultPipeline(tx, tenantId);
  return {
    pipelineId: p.id,
    stages: p.stages.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      tone: s.tone,
    })),
  };
}

function capabilities(ctx: TenantContext) {
  return {
    create: canCreateLead(ctx),
    partner: isPartnerOnly(ctx),
    update: can(ctx, "lead.update"),
    reassign: can(ctx, "lead.reassign"),
    merge: can(ctx, "lead.merge"),
    remove: can(ctx, "lead.delete"),
    import: can(ctx, "lead.import"),
    reveal: canRevealPhone(ctx),
    book: can(ctx, "booking.manage"),
    bookings: can(ctx, "booking.read"),
    export: canExport(ctx, "leads"),
    privacy: can(ctx, "privacy.manage"),
  };
}
export type LeadCapabilities = ReturnType<typeof capabilities>;

// ---- List ----------------------------------------------------------------------------------------

const savedFilters = z.object({
  view: z.enum(["open", "waiting", "won", "lost", "all"]).optional(),
  stageId: z.uuid().optional(),
  ownerId: z.union([z.uuid(), z.literal("none"), z.literal("me")]).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  tag: z.string().max(30).optional(),
  idle: z.enum(["3", "7", "14", "30"]).optional(),
  followup: z.enum(FOLLOWUP_FILTERS).optional(),
  band: z.enum(SCORE_BANDS).optional(),
  sort: z.enum(["recent", "score"]).optional(),
});

/** A saved list's filters (your own or a shared one) over the URL's; unknown keys are dropped. */
async function applySmartList<T extends { list?: string }>(tx: Tx, ctx: TenantContext, input: T) {
  const l = (
    await tx
      .select({ filters: smartLists.filters })
      .from(smartLists)
      .where(
        and(
          eq(smartLists.id, input.list!),
          or(eq(smartLists.userId, ctx.userId), isNull(smartLists.userId)),
        ),
      )
  )[0];
  if (!l) throw new NotFoundError();
  const saved = savedFilters.safeParse(l.filters);
  return { ...input, ...(saved.success ? saved.data : {}) };
}

/** Follow-up filters for the lead list and smart lists. */
export function followupFilter(f: FollowupFilter): SQL {
  const now = new Date();
  switch (f) {
    case "overdue":
      return sql`EXISTS (SELECT 1 FROM tasks t WHERE t.lead_id = ${leads.id} AND t.done_at IS NULL AND t.due_at < ${now})`;
    case "today":
      return sql`EXISTS (SELECT 1 FROM tasks t WHERE t.lead_id = ${leads.id} AND t.done_at IS NULL AND t.due_at < ${istDayStart(now, 1)})`;
    case "none":
      return sql`(${pipelineStages.category} = 'open' AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.lead_id = ${leads.id} AND t.done_at IS NULL))`;
    case "visit":
      return sql`EXISTS (SELECT 1 FROM site_visits v WHERE v.lead_id = ${leads.id} AND v.status IN ('scheduled', 'confirmed') AND v.scheduled_at >= ${istDayStart(now)})`;
    case "no_feedback":
      // A visit marked done without the buyer's feedback written down.
      return sql`EXISTS (SELECT 1 FROM site_visits v WHERE v.lead_id = ${leads.id} AND v.status = 'done' AND coalesce(btrim(v.feedback), '') = '')`;
  }
}

const scoreJoin = () => leadScores;
const scoreOn = () => and(eq(leadScores.tenantId, leads.tenantId), eq(leadScores.leadId, leads.id));

export const listLeads = defineQuery({
  name: "leads.list",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({
    q: z.string().trim().max(80).optional(),
    stageId: z.uuid().optional(),
    ownerId: z.union([z.uuid(), z.literal("none"), z.literal("me")]).optional(),
    source: z.enum(LEAD_SOURCES).optional(),
    tag: z.string().trim().toLowerCase().max(30).optional(),
    view: z.enum(["open", "waiting", "won", "lost", "all"]).default("open"),
    /** No activity for this many days. */
    idle: z.enum(["3", "7", "14", "30"]).optional(),
    followup: z.enum(FOLLOWUP_FILTERS).optional(),
    /** M27: hot, warm or cold by lead score. */
    band: z.enum(SCORE_BANDS).optional(),
    /** M27: hottest first instead of most recent activity. */
    sort: z.enum(["recent", "score"]).optional(),
    list: z.uuid().optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
  }),
  probe: (b) => [
    { stageId: b.stageId },
    { ownerId: b.ownerUserId },
    { q: "Bravo" },
    { list: b.smartListId },
  ],
  handler: async ({ tx, ctx, input: raw }) => {
    const input = raw.list ? await applySmartList(tx, ctx, raw) : raw;
    const opts = await stageOptions(tx, ctx.tenantId);
    const conds: (SQL | undefined)[] = [leadVisible(ctx)];
    if (input.stageId) conds.push(eq(leads.stageId, input.stageId));
    if (input.ownerId === "none") conds.push(isNull(leads.ownerId));
    else if (input.ownerId === "me") conds.push(eq(leads.ownerId, ctx.userId));
    else if (input.ownerId) conds.push(eq(leads.ownerId, input.ownerId));
    if (input.idle)
      conds.push(lt(leads.lastActivityAt, new Date(Date.now() - Number(input.idle) * 86_400_000)));
    if (input.followup) conds.push(followupFilter(input.followup));
    if (input.band) conds.push(eq(leadScores.band, input.band));
    if (input.source) conds.push(eq(leads.source, input.source));
    if (input.tag) conds.push(sql`${input.tag} = ANY(${leads.tags})`);
    if (input.view === "waiting")
      conds.push(
        eq(pipelineStages.category, "open"),
        isNull(leads.firstRespondedAt),
        sql`${leads.firstResponseDueAt} IS NOT NULL`,
      );
    else if (input.view !== "all") conds.push(eq(pipelineStages.category, input.view));
    if (input.q) {
      const phone = /\d{6,}/.test(input.q.replace(/\D/g, "")) ? normalizePhone(input.q) : null;
      if (phone) {
        const h = blindIndex(ctx.tenantId, "phone", phone);
        conds.push(or(eq(contacts.phoneHash, h), eq(contacts.altPhoneHash, h)));
      } else if (input.q.includes("@")) {
        conds.push(
          eq(contacts.emailHash, contactHashes(ctx.tenantId, { email: input.q }).emailHash!),
        );
      } else {
        const like = `%${input.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
        conds.push(
          or(ilike(contacts.name, like), sql`${input.q.toLowerCase()} = ANY(${leads.tags})`),
        );
      }
    }
    const where = and(...conds);
    const base = tx
      .select({
        id: leads.id,
        name: contacts.name,
        phoneEnc: contacts.phoneEnc,
        stageId: leads.stageId,
        stageName: pipelineStages.name,
        stageTone: pipelineStages.tone,
        stageCategory: pipelineStages.category,
        ownerId: leads.ownerId,
        ownerName: users.name,
        source: leads.source,
        purpose: leads.purpose,
        budgetMinPaise: leads.budgetMinPaise,
        budgetMaxPaise: leads.budgetMaxPaise,
        bhk: leads.bhk,
        localities: leads.localities,
        tags: leads.tags,
        lastActivityAt: leads.lastActivityAt,
        createdAt: leads.createdAt,
        firstResponseDueAt: leads.firstResponseDueAt,
        firstRespondedAt: leads.firstRespondedAt,
        score: leadScores.score,
        band: leadScores.band,
      })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .leftJoin(users, eq(users.id, leads.ownerId))
      .leftJoin(scoreJoin(), scoreOn())
      .where(where)
      .orderBy(
        ...(input.view === "waiting"
          ? [asc(leads.firstResponseDueAt), desc(leads.id)]
          : input.sort === "score"
            ? [sql`${leadScores.score} desc nulls last`, desc(leads.lastActivityAt), desc(leads.id)]
            : [desc(leads.lastActivityAt), desc(leads.id)]),
      )
      .limit(PAGE_SIZE)
      .offset((input.page - 1) * PAGE_SIZE);
    const rows = await base;
    const total = await tx
      .select({ n: count() })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .leftJoin(scoreJoin(), scoreOn())
      .where(where);
    const items = await mapSeq(rows, async (r) => {
      const { phoneEnc, ...rest } = r;
      return {
        ...rest,
        phone: phoneView(ctx, await decryptOptional(tx, ctx.tenantId, F.phone, phoneEnc)),
      };
    });
    const overdue = await overdueByLead(
      tx,
      items.map((i) => i.id),
    );
    return {
      items: items.map((i) => ({ ...i, overdueTasks: overdue.get(i.id) ?? 0 })),
      lists: await smartListsFor(tx, ctx),
      canShareLists: can(ctx, "settings.manage"),
      total: total[0]?.n ?? 0,
      page: input.page,
      pageSize: PAGE_SIZE,
      stages: opts.stages,
      members:
        can(ctx, "lead.read.team") || can(ctx, "lead.read.all") ? await memberOptions(tx) : [],
      can: capabilities(ctx),
    };
  },
});
export type LeadListItem = Awaited<ReturnType<typeof listLeads.run>>["items"][number];

// ---- Form options ----------------------------------------------------------------------------------

export const leadFormOptions = defineQuery({
  name: "leads.formOptions",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const opts = await stageOptions(tx, ctx.tenantId);
    const projectRows = can(ctx, "inventory.read")
      ? await tx
          .select({ id: projects.id, name: projects.name, locality: projects.locality })
          .from(projects)
          .orderBy(asc(projects.name))
          .limit(500)
      : [];
    return {
      ...opts,
      members: can(ctx, "lead.reassign") ? await memberOptions(tx) : [],
      projects: projectRows,
      me: { userId: ctx.userId, name: ctx.userName },
      can: capabilities(ctx),
    };
  },
});

// ---- Detail -------------------------------------------------------------------------------------------

export type TimelineItem = {
  id: string;
  kind: string;
  at: Date;
  actorName: string | null;
  data: Record<string, unknown>;
  note: { id: string; body: string; mine: boolean } | null;
};

/** A lead's activity history, newest first, with note bodies; notes with no activity row trail. */
export async function timelineFor(tx: Tx, ctx: TenantContext, leadId: string, limit: number) {
  const acts = await tx
    .select({
      id: activities.id,
      kind: activities.kind,
      at: activities.createdAt,
      data: activities.data,
      actorName: users.name,
    })
    .from(activities)
    .leftJoin(users, eq(users.id, activities.actorUserId))
    .where(eq(activities.leadId, leadId))
    .orderBy(desc(activities.createdAt))
    .limit(limit);
  const noteRows = await tx
    .select({ id: notes.id, body: notes.body, authorId: notes.authorId })
    .from(notes)
    .where(eq(notes.leadId, leadId));
  const noteById = new Map(noteRows.map((n) => [n.id, n]));
  const timeline: TimelineItem[] = acts.map((a) => {
    const n = typeof a.data.noteId === "string" ? noteById.get(a.data.noteId) : undefined;
    return {
      id: a.id,
      kind: a.kind,
      at: a.at,
      actorName: a.actorName,
      data: a.data,
      note: n ? { id: n.id, body: n.body, mine: n.authorId === ctx.userId } : null,
    };
  });
  // Notes written at creation (no activity row of their own) still show.
  const linked = new Set(timeline.map((t) => t.note?.id).filter(Boolean));
  const looseNotes = noteRows
    .filter((n) => !linked.has(n.id))
    .map((n) => ({ id: n.id, body: n.body, mine: n.authorId === ctx.userId }));

  return { timeline, looseNotes };
}

export const getLead = defineQuery({
  name: "leads.get",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => [{ leadId: b.leadId }, { leadId: b.leadId2 }],
  handler: async ({ tx, ctx, input }) => {
    const l = await getVisibleLead(tx, ctx, input.leadId);
    const c = (await tx.select().from(contacts).where(eq(contacts.id, l.contactId)).limit(1))[0]!;
    const contact: ContactView = await serializeContact(tx, ctx, c);
    const opts = await stageOptions(tx, ctx.tenantId);
    const pipelineStagesRows =
      opts.pipelineId === l.pipelineId
        ? opts.stages
        : (
            await tx
              .select()
              .from(pipelineStages)
              .where(eq(pipelineStages.pipelineId, l.pipelineId))
              .orderBy(asc(pipelineStages.position))
          ).map((s) => ({ id: s.id, name: s.name, category: s.category, tone: s.tone }));
    const stage = pipelineStagesRows.find((s) => s.id === l.stageId) ?? null;
    const owner = l.ownerId
      ? ((await tx.select({ name: users.name }).from(users).where(eq(users.id, l.ownerId)))[0]
          ?.name ?? null)
      : null;
    const interested = await tx
      .select({ id: projects.id, name: projects.name, locality: projects.locality })
      .from(leadProjects)
      .innerJoin(projects, eq(projects.id, leadProjects.projectId))
      .where(eq(leadProjects.leadId, l.id));

    const { timeline, looseNotes } = await timelineFor(tx, ctx, l.id, 200);

    const files = await tx
      .select()
      .from(attachments)
      .where(
        and(
          eq(attachments.entityType, "lead"),
          eq(attachments.entityId, l.id),
          isNull(attachments.deletedAt),
          isNull(attachments.fieldKey),
        ),
      )
      .orderBy(desc(attachments.createdAt));
    const fileViews = await mapSeq(files, async (f) => ({
      id: f.id,
      kind: f.kind,
      name: await decryptField(tx, ctx.tenantId, F.attachmentName, f.fileNameEnc),
      contentType: f.contentType,
      sizeBytes: f.sizeBytes,
      durationSec: f.durationSec,
      sharedWithBuyer: f.sharedWithBuyer,
      createdAt: f.createdAt,
    }));

    const consentRows = await tx
      .select({
        id: consents.id,
        purpose: consents.purpose,
        source: consents.source,
        grantedAt: consents.grantedAt,
        withdrawnAt: consents.withdrawnAt,
        noticeVersion: consents.noticeVersion,
      })
      .from(consents)
      .where(eq(consents.contactId, c.id))
      .orderBy(desc(consents.grantedAt));

    // Possible duplicates: other contacts sharing a phone/email, and this contact's other leads.
    const hashes = [c.phoneHash, c.altPhoneHash].filter((h): h is string => !!h);
    const dupContacts: string[] = [];
    if (hashes.length || c.emailHash) {
      const conds = [];
      if (hashes.length)
        conds.push(inArray(contacts.phoneHash, hashes), inArray(contacts.altPhoneHash, hashes));
      if (c.emailHash) conds.push(eq(contacts.emailHash, c.emailHash));
      const rows = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(or(...conds), sql`${contacts.id} <> ${c.id}`, isNull(contacts.anonymizedAt)))
        .limit(10);
      dupContacts.push(...rows.map((r) => r.id));
    }
    const dups = await describeDuplicates(tx, ctx, dupContacts);
    const siblings = await tx
      .select({ id: leads.id, stageName: pipelineStages.name, createdAt: leads.createdAt })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .where(and(eq(leads.contactId, c.id), sql`${leads.id} <> ${l.id}`, leadVisible(ctx)));

    return {
      lead: {
        id: l.id,
        source: l.source,
        subSource: l.subSource,
        budgetMinPaise: l.budgetMinPaise,
        budgetMaxPaise: l.budgetMaxPaise,
        purpose: l.purpose,
        bhk: l.bhk,
        propertyTypes: l.propertyTypes,
        localities: l.localities,
        possessionTimeline: l.possessionTimeline,
        tags: l.tags,
        stageId: l.stageId,
        ownerId: l.ownerId,
        ownerName: owner,
        lostReason: l.lostReason,
        lostReasonCode: l.lostReasonCode,
        createdAt: l.createdAt,
        lastActivityAt: l.lastActivityAt,
        firstResponseDueAt: l.firstResponseDueAt,
        firstRespondedAt: l.firstRespondedAt,
        projectIds: interested.map((p) => p.id),
      },
      stage,
      stages: pipelineStagesRows,
      contact,
      projects: interested,
      timeline,
      looseNotes,
      files: fileViews,
      consents: consentRows,
      duplicates: { ...dups, otherLeads: siblings },
      bookings: can(ctx, "booking.read")
        ? await tx
            .select({
              id: bookings.id,
              stage: bookings.stage,
              bookedOn: bookings.bookedOn,
              agreementValuePaise: bookings.agreementValuePaise,
            })
            .from(bookings)
            .where(and(eq(bookings.leadId, l.id), visibleBooking(ctx)))
            .orderBy(desc(bookings.bookedOn))
        : [],
      closed: Boolean(l.closedAt),
      can: capabilities(ctx),
    };
  },
});
export type LeadDetail = Awaited<ReturnType<typeof getLead.run>>;
export type { ContactView, PhoneView };

// ---- Pipelines (settings) --------------------------------------------------------------------------------

export const getPipeline = defineQuery({
  name: "pipelines.get",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const p = await ensureDefaultPipeline(tx, ctx.tenantId);
    const name = (
      await tx.select({ name: pipelines.name }).from(pipelines).where(eq(pipelines.id, p.id))
    )[0]?.name;
    const counts = await tx
      .select({ stageId: leads.stageId, n: count() })
      .from(leads)
      .where(and(eq(leads.pipelineId, p.id), isNull(leads.deletedAt)))
      .groupBy(leads.stageId);
    const byStage = new Map(counts.map((c) => [c.stageId, c.n]));
    return {
      id: p.id,
      name: name ?? "Sales",
      stages: p.stages.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        tone: s.tone,
        leads: byStage.get(s.id) ?? 0,
      })),
      canManage: can(ctx, "settings.manage"),
    };
  },
});

// ---- Imports ------------------------------------------------------------------------------------------------

export const listImports = defineQuery({
  name: "imports.list",
  auth: "tenant",
  permission: "lead.import",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) =>
    tx
      .select({
        id: leadImports.id,
        fileName: leadImports.fileName,
        status: leadImports.status,
        totalRows: leadImports.totalRows,
        counts: leadImports.counts,
        createdAt: leadImports.createdAt,
        createdByName: users.name,
      })
      .from(leadImports)
      .leftJoin(users, eq(users.id, leadImports.createdBy))
      .orderBy(desc(leadImports.createdAt))
      .limit(20),
});

export const getImportQuery = defineQuery({
  name: "imports.get",
  auth: "tenant",
  permission: "lead.import",
  input: z.object({ importId: z.uuid() }),
  probe: (b) => ({ importId: b.importId }),
  handler: async ({ tx, ctx, input }) => {
    const imp = await getImport(tx, input.importId);
    const opts = await stageOptions(tx, ctx.tenantId);
    const progressed = ["previewed", "queued", "running", "done", "failed"].includes(imp.status);
    return {
      import: {
        id: imp.id,
        fileName: imp.fileName,
        status: imp.status,
        headers: imp.headers,
        mapping: imp.mapping ?? {},
        defaults: imp.defaults,
        counts: imp.counts,
        totalRows: imp.totalRows,
        stale:
          (imp.status === "running" || imp.status === "queued") &&
          imp.updatedAt.getTime() < Date.now() - 10 * 60_000,
      },
      sample: await sampleRows(tx, ctx.tenantId, imp.id, canRevealPhone(ctx)),
      rows: progressed ? await previewRows(tx, ctx.tenantId, imp.id, imp.mapping ?? {}) : [],
      stages: opts.stages,
      members: can(ctx, "lead.reassign") ? await memberOptions(tx) : [],
      me: { userId: ctx.userId, name: ctx.userName },
      canReassign: can(ctx, "lead.reassign"),
    };
  },
});
