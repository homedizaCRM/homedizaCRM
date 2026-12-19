import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import {
  attachments,
  bookings,
  contacts,
  customFieldDefs,
  leads,
  projects,
  units,
} from "@/server/db/schema";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/ops/errors";
import { canCustom, type PolicySubject } from "@/server/policy";
import { getVisibleBooking } from "./bookings";
import { discardAttachment, filesFor, findAttachment, storeAttachment } from "./files";
import { getVisibleLead, leadVisible } from "./leads";
import {
  CUSTOM_ENTITIES,
  CUSTOM_FIELD_TYPES,
  CUSTOM_KEY,
  MAX_CUSTOM_FIELDS,
  keyFromLabel,
  mergeCustomValues,
  type CustomEntity,
  type CustomFieldDef,
} from "@/lib/custom-fields";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";

type Subject = PolicySubject & { tenantId: string };

const label = z.string().trim().min(1, "Give the field a name.").max(60).pipe(noAadhaar);
const option = z.string().trim().min(1).max(60).pipe(noAadhaar);

export const fieldDefInput = z
  .object({
    id: z.uuid().optional(),
    entity: z.enum(CUSTOM_ENTITIES),
    label,
    type: z.enum(CUSTOM_FIELD_TYPES),
    options: z.array(option).max(30).default([]),
    required: z.boolean().default(false),
  })
  .refine((v) => !["select", "multiselect"].includes(v.type) || v.options.length >= 2, {
    message: "Add at least two options.",
    path: ["options"],
  });

export async function activeDefs(tx: Tx, entity: CustomEntity): Promise<CustomFieldDef[]> {
  return tx
    .select({
      key: customFieldDefs.key,
      label: customFieldDefs.label,
      type: customFieldDefs.type,
      options: customFieldDefs.options,
      required: customFieldDefs.required,
    })
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.entity, entity), isNull(customFieldDefs.archivedAt)))
    .orderBy(asc(customFieldDefs.position), asc(customFieldDefs.createdAt));
}

export async function saveFieldDef(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof fieldDefInput>,
) {
  const options = [...new Set(input.options)];
  if (input.id) {
    const [d] = await tx.select().from(customFieldDefs).where(eq(customFieldDefs.id, input.id));
    if (!d || d.entity !== input.entity) throw new NotFoundError();
    // The type is fixed once values may exist; a new type is a new field.
    if (d.type !== input.type)
      throw new ValidationError("A field's type can't change. Archive it and add a new one.", {
        type: ["A field's type can't change. Archive it and add a new one."],
      });
    await tx
      .update(customFieldDefs)
      .set({ label: input.label, options, required: input.required })
      .where(eq(customFieldDefs.id, d.id));
    await record(tx, actor, {
      action: "custom_field.update",
      entityType: "custom_field",
      entityId: d.id,
      before: { label: d.label, options: d.options, required: d.required },
      after: { label: input.label, options, required: input.required },
    });
    return { id: d.id };
  }
  const [{ n, maxPos }] = (await tx
    .select({
      n: sql<number>`count(*) filter (where ${customFieldDefs.archivedAt} is null)::int`,
      maxPos: sql<number>`coalesce(max(${customFieldDefs.position}), -1)::int`,
    })
    .from(customFieldDefs)
    .where(eq(customFieldDefs.entity, input.entity))) as [{ n: number; maxPos: number }];
  if (n >= MAX_CUSTOM_FIELDS)
    throw new ValidationError(`Up to ${MAX_CUSTOM_FIELDS} fields per record type.`);
  // Keys are never reused, even after a field is archived, so old values never change meaning.
  const base = keyFromLabel(input.label);
  let key = base;
  for (let i = 2; ; i++) {
    const [taken] = await tx
      .select({ id: customFieldDefs.id })
      .from(customFieldDefs)
      .where(and(eq(customFieldDefs.entity, input.entity), eq(customFieldDefs.key, key)));
    if (!taken) break;
    key = `${base.slice(0, 36)}_${i}`;
  }
  if (!CUSTOM_KEY.test(key))
    throw new ValidationError("Use a name with letters.", { label: ["Use a name with letters."] });
  const id = uuidv7();
  await tx.insert(customFieldDefs).values({
    id,
    tenantId: ctx.tenantId,
    entity: input.entity,
    key,
    label: input.label,
    type: input.type,
    options,
    required: input.required,
    position: maxPos + 1,
    createdBy: ctx.userId,
  });
  await record(tx, actor, {
    action: "custom_field.create",
    entityType: "custom_field",
    entityId: id,
    after: { entity: input.entity, key, label: input.label, type: input.type },
  });
  return { id, key };
}

export async function setFieldArchived(
  tx: Tx,
  actor: AuditActor,
  input: { id: string; archived: boolean },
) {
  const [d] = await tx
    .update(customFieldDefs)
    .set({ archivedAt: input.archived ? new Date() : null })
    .where(eq(customFieldDefs.id, input.id))
    .returning({ id: customFieldDefs.id, key: customFieldDefs.key });
  if (!d) throw new NotFoundError();
  await record(tx, actor, {
    action: input.archived ? "custom_field.archive" : "custom_field.restore",
    entityType: "custom_field",
    entityId: d.id,
    after: { key: d.key },
  });
  return { id: d.id };
}

export async function moveFieldDef(
  tx: Tx,
  actor: AuditActor,
  input: { id: string; direction: "up" | "down" },
) {
  const [d] = await tx.select().from(customFieldDefs).where(eq(customFieldDefs.id, input.id));
  if (!d) throw new NotFoundError();
  const list = await tx
    .select({ id: customFieldDefs.id })
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.entity, d.entity), isNull(customFieldDefs.archivedAt)))
    .orderBy(asc(customFieldDefs.position), asc(customFieldDefs.createdAt));
  const i = list.findIndex((x) => x.id === d.id);
  const j = input.direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return { id: d.id };
  [list[i], list[j]] = [list[j]!, list[i]!];
  for (const [pos, x] of list.entries())
    await tx.update(customFieldDefs).set({ position: pos }).where(eq(customFieldDefs.id, x.id));
  await record(tx, actor, {
    action: "custom_field.reorder",
    entityType: "custom_field",
    entityId: d.id,
    after: { direction: input.direction },
  });
  return { id: d.id };
}

// ---- Values on records ---------------------------------------------------------------------------

/** Load the record's stored values after the record-level scope check; not found otherwise. */
async function storedValues(
  tx: Tx,
  ctx: Subject,
  entity: CustomEntity,
  id: string,
): Promise<Record<string, unknown>> {
  switch (entity) {
    case "lead":
      return (await getVisibleLead(tx, ctx, id)).custom;
    case "contact": {
      // A contact is reachable only through a lead the user can see.
      const [c] = await tx
        .select({ custom: contacts.custom })
        .from(contacts)
        .innerJoin(leads, eq(leads.contactId, contacts.id))
        .where(and(eq(contacts.id, id), leadVisible(ctx), isNull(contacts.anonymizedAt)))
        .limit(1);
      if (!c) throw new NotFoundError();
      return c.custom;
    }
    case "project": {
      const [p] = await tx
        .select({ custom: projects.custom })
        .from(projects)
        .where(eq(projects.id, id));
      if (!p) throw new NotFoundError();
      return p.custom;
    }
    case "unit": {
      const [u] = await tx.select({ custom: units.custom }).from(units).where(eq(units.id, id));
      if (!u) throw new NotFoundError();
      return u.custom;
    }
    case "booking":
      return (await getVisibleBooking(tx, ctx, id)).custom;
  }
}

export async function customForRecord(tx: Tx, ctx: Subject, entity: CustomEntity, id: string) {
  if (!canCustom(ctx, entity, "read")) throw new NotFoundError();
  const values = await storedValues(tx, ctx, entity, id);
  const defs = await activeDefs(tx, entity);
  // File fields: the stored value is an attachment id; show its (decrypted) name.
  const files: Record<string, { id: string; name: string }> = {};
  if (defs.some((d) => d.type === "file"))
    for (const f of await filesFor(tx, ctx.tenantId, entity, [id], { fieldFiles: true }))
      if (f.fieldKey && values[f.fieldKey] === f.id) files[f.fieldKey] = { id: f.id, name: f.name };
  return { defs, values, files, canEdit: canCustom(ctx, entity, "edit") };
}

const CUSTOM_TABLES = {
  lead: leads,
  contact: contacts,
  project: projects,
  unit: units,
  booking: bookings,
} as const;

/** The active file-type field `key` of this entity, or a validation error. */
async function fileDef(tx: Tx, entity: CustomEntity, key: string) {
  const def = (await activeDefs(tx, entity)).find((d) => d.key === key);
  if (!def || def.type !== "file") throw new ValidationError("This field doesn't take files.");
  return def;
}

export const customFileInput = z.object({
  entity: z.enum(CUSTOM_ENTITIES),
  id: z.uuid(),
  key: z.string().regex(CUSTOM_KEY),
});

/**
 * Upload the file for a custom field of type "file" on a record. The record's scope and edit
 * permission are checked first; a file already in the field is replaced (its bytes deleted).
 * Audited as a custom value change, naming the field but never the file.
 */
export async function uploadCustomFile(
  tx: Tx,
  ctx: Subject & { userId: string },
  actor: AuditActor,
  input: z.output<typeof customFileInput> & { file: File },
) {
  if (!canCustom(ctx, input.entity, "read")) throw new NotFoundError();
  const stored = await storedValues(tx, ctx, input.entity, input.id);
  if (!canCustom(ctx, input.entity, "edit")) throw new ForbiddenError();
  await fileDef(tx, input.entity, input.key);
  const f = await storeAttachment(tx, ctx, {
    file: input.file,
    kind: "document",
    entityType: input.entity,
    entityId: input.id,
    fieldKey: input.key,
  });
  const prev = stored[input.key];
  if (typeof prev === "string") {
    const old = await findAttachment(tx, prev, input.entity, input.key);
    if (old && old.entityId === input.id) await discardAttachment(tx, ctx.tenantId, old.id);
  }
  const table = CUSTOM_TABLES[input.entity];
  await tx
    .update(table)
    .set({ custom: { ...stored, [input.key]: f.id } })
    .where(eq(table.id, input.id));
  await record(tx, actor, {
    action: "custom_values.update",
    entityType: input.entity,
    entityId: input.id,
    after: { fields: [input.key], attachmentId: f.id, contentType: f.contentType },
  });
  return { id: f.id };
}

/** Clear a file field. A required field can only be replaced, not emptied. */
export async function removeCustomFile(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof customFileInput>,
) {
  if (!canCustom(ctx, input.entity, "read")) throw new NotFoundError();
  const stored = await storedValues(tx, ctx, input.entity, input.id);
  if (!canCustom(ctx, input.entity, "edit")) throw new ForbiddenError();
  const def = await fileDef(tx, input.entity, input.key);
  if (def.required)
    throw new ValidationError(`${def.label} is required. Upload a new file instead.`);
  const prev = stored[input.key];
  if (typeof prev !== "string") return { id: input.id };
  const old = await findAttachment(tx, prev, input.entity, input.key);
  if (old && old.entityId === input.id) await discardAttachment(tx, ctx.tenantId, old.id);
  const next = { ...stored };
  delete next[input.key];
  const table = CUSTOM_TABLES[input.entity];
  await tx.update(table).set({ custom: next }).where(eq(table.id, input.id));
  await record(tx, actor, {
    action: "custom_values.update",
    entityType: input.entity,
    entityId: input.id,
    after: { fields: [input.key], removed: true },
  });
  return { id: input.id };
}

/**
 * The file in a custom field, for opening: the record must be in the user's scope and the file
 * must still be the field's current value. Not found otherwise.
 */
export async function getVisibleCustomFile(tx: Tx, ctx: Subject, attachmentId: string) {
  const [a] = await tx
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.id, attachmentId),
        isNull(attachments.deletedAt),
        sql`${attachments.fieldKey} is not null`,
      ),
    )
    .limit(1);
  const entity = CUSTOM_ENTITIES.find((e) => e === a?.entityType);
  if (!a || !entity || !a.fieldKey || !canCustom(ctx, entity, "read")) throw new NotFoundError();
  const stored = await storedValues(tx, ctx, entity, a.entityId);
  if (stored[a.fieldKey] !== a.id) throw new NotFoundError();
  return { attachment: a, entity };
}

export const customValuesInput = z.object({
  entity: z.enum(CUSTOM_ENTITIES),
  id: z.uuid(),
  values: z.record(z.string().max(40), z.unknown()),
});

export async function saveCustomValues(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof customValuesInput>,
) {
  if (!canCustom(ctx, input.entity, "read")) throw new NotFoundError();
  const stored = await storedValues(tx, ctx, input.entity, input.id);
  if (!canCustom(ctx, input.entity, "edit")) throw new ForbiddenError();
  const defs = await activeDefs(tx, input.entity);
  const r = mergeCustomValues(defs, stored, input.values);
  if (!r.ok) throw new ValidationError("Check the highlighted fields.", r.errors);
  const table = CUSTOM_TABLES[input.entity];
  await tx.update(table).set({ custom: r.values }).where(eq(table.id, input.id));
  // Audit which fields changed, never their values (custom text may still be personal).
  const changed = [...new Set([...Object.keys(stored), ...Object.keys(r.values)])].filter(
    (k) => JSON.stringify(stored[k]) !== JSON.stringify(r.values[k]),
  );
  await record(tx, actor, {
    action: "custom_values.update",
    entityType: input.entity,
    entityId: input.id,
    after: { fields: changed },
  });
  return { id: input.id, changed };
}
