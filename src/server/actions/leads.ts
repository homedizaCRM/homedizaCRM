"use server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { diff, record } from "@/server/audit";
import { decryptOptional, encryptField, encryptOptional, blindIndex } from "@/server/crypto";
import {
  attachments,
  consents,
  contacts,
  leadProjects,
  leads,
  notes,
  pipelineStages,
  projects,
} from "@/server/db/schema";
import {
  addActivity,
  checkBudget,
  contactFields,
  createLead,
  createLeadInput,
  F,
  getVisibleContact,
  getVisibleLead,
  leadAuditView,
  mergeLeads,
  phoneInput,
  reassignLeads,
  recordConsents,
  requirementFields,
  stageOf,
} from "@/server/domain/leads";
import { defineAction } from "@/server/ops/define";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/ops/errors";
import { deleteObject, objectKey, putObject, storageEnabled } from "@/server/storage";
import { baseType, sniffType } from "@/lib/file-sniff";
import {
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  DOCUMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  VOICE_TYPES,
} from "@/lib/lead-options";
import { maskEmail, maskPhone, normalizeEmail } from "@/lib/phone";
import { uuidv7 } from "@/lib/uuid";
import { freeText, noAadhaar } from "@/lib/validation";

const probeContact = {
  name: "Probe Buyer",
  phone: "9000000001",
  altPhone: null,
  email: null,
  pan: null,
  aadhaarLast4: null,
  language: null,
  city: null,
};
const probeConsent = { source: "walk_in", purposes: ["servicing"], confirmed: true } as const;

export const createLeadAction = defineAction({
  name: "leads.create",
  auth: "tenant",
  permission: "lead.create",
  input: createLeadInput,
  probe: (b) => [
    {
      contact: probeContact,
      lead: { stageId: b.stageId, ownerId: b.agentUserId, projectIds: [b.projectId] },
      consent: probeConsent,
    },
    {
      contact: probeContact,
      lead: {},
      consent: probeConsent,
      existingContactId: b.contactId,
    },
  ],
  handler: ({ tx, ctx, input, actor }) => createLead(tx, ctx, actor, input, { asPartner: false }),
});

/** Channel partners register buyers: unassigned, source = channel partner, no duplicates. */
export const registerLeadAction = defineAction({
  name: "leads.register",
  auth: "tenant",
  permission: "channel.lead.register",
  input: createLeadInput,
  probe: (b) => ({
    contact: probeContact,
    lead: { projectIds: [b.projectId] },
    consent: { ...probeConsent, source: "channel_partner" },
  }),
  handler: ({ tx, ctx, input, actor }) => createLead(tx, ctx, actor, input, { asPartner: true }),
});

export const updateLeadAction = defineAction({
  name: "leads.update",
  auth: "tenant",
  permission: "lead.update",
  input: requirementFields
    .extend({ leadId: z.uuid() })
    .superRefine((v, ctx) => checkBudget(v, ctx)),
  probe: (b) => ({ leadId: b.leadId, tags: ["hijacked"], projectIds: [b.projectId] }),
  handler: async ({ tx, ctx, input, actor }) => {
    const l = await getVisibleLead(tx, ctx, input.leadId);
    const projectIds = [...new Set(input.projectIds)];
    if (projectIds.length) {
      const found = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(inArray(projects.id, projectIds));
      if (found.length !== projectIds.length)
        throw new ValidationError("Some projects were not found.", {
          projectIds: ["Pick projects from the list."],
        });
    }
    const next = {
      source: input.source,
      subSource: input.subSource,
      budgetMinPaise: input.budgetMin,
      budgetMaxPaise: input.budgetMax,
      purpose: input.purpose,
      bhk: [...new Set(input.bhk)],
      propertyTypes: [...new Set(input.propertyTypes)],
      localities: input.localities,
      possessionTimeline: input.possessionTimeline ?? null,
      tags: [...new Set(input.tags)],
    };
    await tx.update(leads).set(next).where(eq(leads.id, l.id));
    const before = await tx
      .select({ projectId: leadProjects.projectId })
      .from(leadProjects)
      .where(eq(leadProjects.leadId, l.id));
    await tx.delete(leadProjects).where(eq(leadProjects.leadId, l.id));
    if (projectIds.length)
      await tx
        .insert(leadProjects)
        .values(
          projectIds.map((projectId) => ({ tenantId: ctx.tenantId, leadId: l.id, projectId })),
        );
    const d = diff(
      { ...leadAuditView(l), subSource: l.subSource, projectIds: before.map((p) => p.projectId) },
      { ...leadAuditView({ ...l, ...next }), subSource: next.subSource, projectIds },
    );
    if (Object.keys(d.after).length) {
      await addActivity(tx, ctx.tenantId, l.id, ctx.userId, "updated", {
        fields: Object.keys(d.after),
      });
      await record(tx, actor, { action: "lead.update", entityType: "lead", entityId: l.id, ...d });
    }
    return { id: l.id };
  },
});

export const changeStageAction = defineAction({
  name: "leads.changeStage",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({
    leadId: z.uuid(),
    stageId: z.uuid(),
    lostReason: freeText(200).optional().nullable(),
  }),
  probe: (b) => ({ leadId: b.leadId, stageId: b.stageId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const l = await getVisibleLead(tx, ctx, input.leadId);
    const stage = await stageOf(tx, input.stageId);
    if (stage.pipelineId !== l.pipelineId) throw new ValidationError("Pick a stage.");
    if (stage.id === l.stageId) return { id: l.id };
    const from = (
      await tx
        .select({ name: pipelineStages.name })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, l.stageId))
    )[0];
    const now = new Date();
    await tx
      .update(leads)
      .set({
        stageId: stage.id,
        stageChangedAt: now,
        closedAt: stage.category === "open" ? null : now,
        lostReason: stage.category === "lost" ? (input.lostReason ?? null) : null,
        firstRespondedAt: l.firstRespondedAt ?? now,
      })
      .where(eq(leads.id, l.id));
    await addActivity(tx, ctx.tenantId, l.id, ctx.userId, "stage_changed", {
      from: from?.name ?? null,
      to: stage.name,
    });
    await record(tx, actor, {
      action: "lead.stage_change",
      entityType: "lead",
      entityId: l.id,
      before: { stageId: l.stageId },
      after: { stageId: stage.id, lostReason: input.lostReason ?? null },
    });
    return { id: l.id };
  },
});

export const reassignLeadsAction = defineAction({
  name: "leads.reassign",
  auth: "tenant",
  permission: "lead.reassign",
  input: z.object({ leadIds: z.array(z.uuid()).min(1).max(500), ownerId: z.uuid() }),
  probe: (b) => ({ leadIds: [b.leadId], ownerId: b.agentUserId }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) =>
    reassignLeads(tx, ctx, actor, input.leadIds, input.ownerId),
});

export const deleteLeadAction = defineAction({
  name: "leads.delete",
  auth: "tenant",
  permission: "lead.delete",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const l = await getVisibleLead(tx, ctx, input.leadId);
    await tx.update(leads).set({ deletedAt: new Date() }).where(eq(leads.id, l.id));
    await record(tx, actor, {
      action: "lead.delete",
      entityType: "lead",
      entityId: l.id,
      before: { contactId: l.contactId, ...leadAuditView(l) },
    });
    return { id: l.id };
  },
});

export const mergeLeadsAction = defineAction({
  name: "leads.merge",
  auth: "tenant",
  permission: "lead.merge",
  input: z.object({ survivorId: z.uuid(), mergedId: z.uuid() }),
  probe: (b) => [
    { survivorId: b.leadId, mergedId: b.leadId2 },
    { survivorId: b.leadId2, mergedId: b.leadId },
  ],
  handler: ({ tx, ctx, input, actor }) =>
    mergeLeads(tx, ctx, actor, input.survivorId, input.mergedId),
});

// ---- Contacts ------------------------------------------------------------------------------------

export const updateContactAction = defineAction({
  name: "contacts.update",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({
    contactId: z.uuid(),
    name: contactFields.shape.name,
    /** Phone, email and PAN are write-only: blank keeps the stored value; `clear` removes it. */
    phone: phoneInput,
    altPhone: phoneInput,
    email: contactFields.shape.email,
    pan: contactFields.shape.pan,
    aadhaarLast4: contactFields.shape.aadhaarLast4,
    language: contactFields.shape.language,
    city: contactFields.shape.city,
    clear: z.array(z.enum(["altPhone", "email", "pan", "aadhaarLast4"])).default([]),
  }),
  probe: (b) => ({ contactId: b.contactId, name: "Hijacked" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const c = await getVisibleContact(tx, ctx, input.contactId);
    if (c.anonymizedAt) throw new ValidationError("This contact was erased.");
    const clear = new Set(input.clear);
    const t = ctx.tenantId;
    const patch: Partial<typeof contacts.$inferInsert> = {
      name: input.name,
      language: input.language ?? null,
      city: input.city,
    };
    const before: Record<string, unknown> = { name: c.name, language: c.language, city: c.city };
    const after: Record<string, unknown> = { ...patch };
    const masked = async (ref: typeof F.phone, enc: string | null) => {
      const v = await decryptOptional(tx, t, ref, enc);
      return v ? maskPhone(v) : null;
    };
    if (input.phone) {
      before.phone = await masked(F.phone, c.phoneEnc);
      patch.phoneEnc = await encryptField(tx, t, F.phone, input.phone);
      patch.phoneHash = blindIndex(t, "phone", input.phone);
      after.phone = maskPhone(input.phone);
    }
    if (input.altPhone || clear.has("altPhone")) {
      before.altPhone = await masked(F.altPhone, c.altPhoneEnc);
      patch.altPhoneEnc = await encryptOptional(tx, t, F.altPhone, input.altPhone);
      patch.altPhoneHash = input.altPhone ? blindIndex(t, "phone", input.altPhone) : null;
      after.altPhone = input.altPhone ? maskPhone(input.altPhone) : null;
    }
    if (input.email || clear.has("email")) {
      const old = await decryptOptional(tx, t, F.email, c.emailEnc);
      before.email = old ? maskEmail(old) : null;
      patch.emailEnc = await encryptOptional(tx, t, F.email, input.email);
      patch.emailHash = input.email ? blindIndex(t, "email", normalizeEmail(input.email)) : null;
      after.email = input.email ? maskEmail(input.email) : null;
    }
    if (input.pan || clear.has("pan")) {
      patch.panEnc = await encryptOptional(tx, t, F.pan, input.pan);
      before.pan = c.panEnc ? "XXXXXX" : null;
      after.pan = input.pan ? `XXXXXX${input.pan.slice(-4)}` : null;
    }
    if (input.aadhaarLast4 || clear.has("aadhaarLast4")) {
      patch.aadhaarLast4 = input.aadhaarLast4;
      before.aadhaarLast4 = c.aadhaarLast4;
      after.aadhaarLast4 = input.aadhaarLast4;
    }
    if (!patch.phoneEnc && !c.phoneEnc && !c.emailEnc && !patch.emailEnc)
      throw new ValidationError("Add a phone or email.", { phone: ["Add a phone or email."] });
    await tx.update(contacts).set(patch).where(eq(contacts.id, c.id));
    const d = diff(before, after);
    if (Object.keys(d.after).length) {
      await record(tx, actor, {
        action: "contact.update",
        entityType: "contact",
        entityId: c.id,
        ...d,
      });
      const visibleLeads = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.contactId, c.id), isNull(leads.deletedAt)));
      for (const l of visibleLeads)
        await addActivity(tx, t, l.id, ctx.userId, "contact_updated", {
          fields: Object.keys(d.after),
        });
    }
    return { id: c.id };
  },
});

export const addConsentAction = defineAction({
  name: "consents.add",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({
    contactId: z.uuid(),
    source: z.enum(CONSENT_SOURCES),
    purposes: z.array(z.enum(CONSENT_PURPOSES)).min(1).max(3),
    confirmed: z.literal(true),
  }),
  probe: (b) => ({
    contactId: b.contactId,
    source: "call",
    purposes: ["marketing"],
    confirmed: true,
  }),
  handler: async ({ tx, ctx, input, actor }) => {
    const c = await getVisibleContact(tx, ctx, input.contactId);
    await recordConsents(tx, ctx.tenantId, c.id, ctx.userId, input, {
      recordedBy: ctx.userId,
      via: "lead_detail",
    });
    await record(tx, actor, {
      action: "consent.grant",
      entityType: "contact",
      entityId: c.id,
      after: { purposes: input.purposes, source: input.source },
    });
    return { id: c.id };
  },
});

export const withdrawConsentAction = defineAction({
  name: "consents.withdraw",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ consentId: z.uuid() }),
  probe: (b) => ({ consentId: b.consentId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const row = (
      await tx.select().from(consents).where(eq(consents.id, input.consentId)).limit(1)
    )[0];
    if (!row) throw new NotFoundError();
    await getVisibleContact(tx, ctx, row.contactId);
    if (row.withdrawnAt) return { id: row.id };
    await tx.update(consents).set({ withdrawnAt: new Date() }).where(eq(consents.id, row.id));
    await record(tx, actor, {
      action: "consent.withdraw",
      entityType: "contact",
      entityId: row.contactId,
      before: { purpose: row.purpose, withdrawnAt: null },
      after: { purpose: row.purpose, withdrawn: true },
    });
    return { id: row.id };
  },
});

// ---- Notes ----------------------------------------------------------------------------------------

export const addNoteAction = defineAction({
  name: "notes.add",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ leadId: z.uuid(), body: z.string().trim().min(1).max(4000).pipe(noAadhaar) }),
  probe: (b) => ({ leadId: b.leadId, body: "Probe note" }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const l = await getVisibleLead(tx, ctx, input.leadId);
    const id = uuidv7();
    await tx.insert(notes).values({
      id,
      tenantId: ctx.tenantId,
      leadId: l.id,
      authorId: ctx.userId,
      body: input.body,
    });
    if (!l.firstRespondedAt && l.ownerId === ctx.userId)
      await tx.update(leads).set({ firstRespondedAt: new Date() }).where(eq(leads.id, l.id));
    await addActivity(tx, ctx.tenantId, l.id, ctx.userId, "note_added", { noteId: id });
    await record(tx, actor, {
      action: "note.create",
      entityType: "lead",
      entityId: l.id,
      after: { noteId: id, length: input.body.length },
    });
    return { id };
  },
});

export const deleteNoteAction = defineAction({
  name: "notes.delete",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ noteId: z.uuid() }),
  probe: (b) => ({ noteId: b.noteId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const n = (await tx.select().from(notes).where(eq(notes.id, input.noteId)).limit(1))[0];
    if (!n) throw new NotFoundError();
    await getVisibleLead(tx, ctx, n.leadId);
    if (n.authorId !== ctx.userId) throw new ForbiddenError("note.own");
    await tx.delete(notes).where(eq(notes.id, n.id));
    await record(tx, actor, {
      action: "note.delete",
      entityType: "lead",
      entityId: n.leadId,
      before: { noteId: n.id, length: n.body.length },
    });
    return { id: n.id };
  },
});

// ---- Documents and voice notes ------------------------------------------------------------------

const ALLOWED: Record<"document" | "voice_note", readonly string[]> = {
  document: DOCUMENT_TYPES,
  voice_note: VOICE_TYPES,
};

export const uploadAttachmentAction = defineAction({
  name: "attachments.upload",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({
    leadId: z.uuid(),
    kind: z.enum(["document", "voice_note"]),
    file: z.instanceof(File),
    durationSec: z.coerce.number().int().min(0).max(3600).optional().nullable(),
  }),
  probe: (b) => ({
    leadId: b.leadId,
    kind: "document",
    file: new File([new TextEncoder().encode("%PDF-1.4 probe")], "probe.pdf", {
      type: "application/pdf",
    }),
  }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const l = await getVisibleLead(tx, ctx, input.leadId);
    if (!storageEnabled()) throw new ValidationError("File storage is not set up yet.");
    const f = input.file;
    if (f.size === 0 || f.size > MAX_ATTACHMENT_BYTES)
      throw new ValidationError("Files can be up to 4 MB.", { file: ["Files can be up to 4 MB."] });
    const bytes = new Uint8Array(await f.arrayBuffer());
    const sniffed = sniffType(bytes);
    const declared = baseType(f.type || "");
    const allowed = ALLOWED[input.kind];
    const type =
      sniffed && allowed.includes(sniffed) && (declared === sniffed || !declared) ? sniffed : null;
    // MediaRecorder on some browsers labels mp4 audio as video/mp4 or webm audio as video/webm.
    const lenient =
      input.kind === "voice_note" &&
      sniffed &&
      allowed.includes(sniffed) &&
      declared.replace(/^video\//, "audio/") === sniffed;
    const contentType = type ?? (lenient ? sniffed : null);
    if (!contentType)
      throw new ValidationError("This file type isn't allowed.", {
        file: [
          input.kind === "document" ? "Use PDF, JPG, PNG or WEBP." : "Use a recorded voice note.",
        ],
      });
    const fileName = (f.name || "file").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 160);
    const key = objectKey(ctx.tenantId, input.kind === "voice_note" ? "voice" : "docs");
    await putObject(ctx.tenantId, key, bytes, contentType);
    const id = uuidv7();
    await tx.insert(attachments).values({
      id,
      tenantId: ctx.tenantId,
      entityType: "lead",
      entityId: l.id,
      kind: input.kind,
      fileNameEnc: await encryptField(tx, ctx.tenantId, F.attachmentName, fileName),
      contentType,
      sizeBytes: f.size,
      durationSec: input.durationSec ?? null,
      storageKey: key,
      uploadedBy: ctx.userId,
    });
    await addActivity(tx, ctx.tenantId, l.id, ctx.userId, "attachment_added", {
      attachmentId: id,
      kind: input.kind,
    });
    await record(tx, actor, {
      action: "attachment.upload",
      entityType: "lead",
      entityId: l.id,
      after: { attachmentId: id, kind: input.kind, contentType, sizeBytes: f.size },
    });
    return { id };
  },
});

export const removeAttachmentAction = defineAction({
  name: "attachments.remove",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ attachmentId: z.uuid() }),
  probe: (b) => ({ attachmentId: b.attachmentId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const a = (
      await tx
        .select()
        .from(attachments)
        .where(and(eq(attachments.id, input.attachmentId), isNull(attachments.deletedAt)))
        .limit(1)
    )[0];
    if (!a || a.entityType !== "lead") throw new NotFoundError();
    await getVisibleLead(tx, ctx, a.entityId);
    await tx.update(attachments).set({ deletedAt: new Date() }).where(eq(attachments.id, a.id));
    await addActivity(tx, ctx.tenantId, a.entityId, ctx.userId, "attachment_removed", {
      attachmentId: a.id,
      kind: a.kind,
    });
    await record(tx, actor, {
      action: "attachment.remove",
      entityType: "lead",
      entityId: a.entityId,
      before: { attachmentId: a.id, kind: a.kind },
    });
    // The bytes go now; the row stays (soft-deleted) for the timeline and audit trail.
    await deleteObject(ctx.tenantId, a.storageKey).catch(() => undefined);
    return { id: a.id };
  },
});
