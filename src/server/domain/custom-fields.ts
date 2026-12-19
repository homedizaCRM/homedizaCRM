import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import { bookings, contacts, customFieldDefs, leads, projects, units } from "@/server/db/schema";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/ops/errors";
import { canCustom, type PolicySubject } from "@/server/policy";
import { getVisibleBooking } from "./bookings";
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
  return { defs: await activeDefs(tx, entity), values, canEdit: canCustom(ctx, entity, "edit") };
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
  const table = {
    lead: leads,
    contact: contacts,
    project: projects,
    unit: units,
    booking: bookings,
  }[input.entity];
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
