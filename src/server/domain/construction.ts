import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import {
  attachments,
  bookingPayments,
  bookings,
  constructionStages,
  constructionUpdates,
  contacts,
  leads,
  projects,
  tenantSettings,
  towers,
  units,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { type PolicySubject } from "@/server/policy";
import { istDateKey } from "@/lib/format";
import { sniffType } from "@/lib/file-sniff";
import { addDays } from "@/lib/loans";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import { getVisibleBooking } from "./bookings";
import { discardAttachment, filesFor, storeAttachment } from "./files";
import { addActivity } from "./leads";

type Subject = PolicySubject & { tenantId: string };

export const MAX_PHOTOS = 6;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

const day = z.iso.date();
const optDay = z
  .union([z.iso.date(), z.literal("")])
  .transform((v) => v || null)
  .nullable()
  .default(null);

async function demandDays(tx: Tx) {
  const [s] = await tx.select({ d: tenantSettings.demandDueDays }).from(tenantSettings).limit(1);
  return s?.d ?? 15;
}

async function projectRow(tx: Tx, projectId: string) {
  const [p] = await tx
    .select({ id: projects.id, name: projects.name, status: projects.status })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!p) throw new NotFoundError();
  return p;
}

async function towerOf(tx: Tx, projectId: string, towerId: string | null) {
  if (!towerId) return null;
  const [t] = await tx
    .select({ id: towers.id })
    .from(towers)
    .where(and(eq(towers.id, towerId), eq(towers.projectId, projectId)));
  if (!t)
    throw new ValidationError("Pick a tower of this project.", {
      towerId: ["Pick a tower of this project."],
    });
  return t.id;
}

async function stageRow(tx: Tx, stageId: string) {
  const [s] = await tx
    .select()
    .from(constructionStages)
    .where(eq(constructionStages.id, stageId))
    .limit(1);
  if (!s) throw new NotFoundError();
  return s;
}

// ---- Reading --------------------------------------------------------------------------------------

export type StageRow = {
  id: string;
  name: string;
  towerId: string | null;
  towerName: string | null;
  position: number;
  plannedOn: string | null;
  completedOn: string | null;
  linked: number;
  linkedPaise: bigint;
};

export type UpdateRow = {
  id: string;
  title: string;
  body: string | null;
  postedOn: string;
  towerId: string | null;
  towerName: string | null;
  stageId: string | null;
  stageName: string | null;
  sharedWithBuyers: boolean;
  photos: { id: string }[];
};

async function stagesOf(tx: Tx, projectId: string, towerIds?: (string | null)[]) {
  const rows = await tx
    .select({
      id: constructionStages.id,
      name: constructionStages.name,
      towerId: constructionStages.towerId,
      towerName: towers.name,
      position: constructionStages.position,
      plannedOn: constructionStages.plannedOn,
      completedOn: constructionStages.completedOn,
      linked: sql<number>`(SELECT count(*)::int FROM booking_payments bp JOIN bookings b ON b.id = bp.booking_id
        WHERE bp.stage_id = ${constructionStages.id} AND b.stage <> 'cancelled')`,
      linkedPaise: sql<string>`(SELECT coalesce(sum(bp.amount_paise), 0)::text FROM booking_payments bp
        JOIN bookings b ON b.id = bp.booking_id
        WHERE bp.stage_id = ${constructionStages.id} AND b.stage <> 'cancelled')`,
    })
    .from(constructionStages)
    .leftJoin(towers, eq(towers.id, constructionStages.towerId))
    .where(
      and(
        eq(constructionStages.projectId, projectId),
        towerIds
          ? or(
              isNull(constructionStages.towerId),
              towerIds.filter((t): t is string => !!t).length
                ? inArray(
                    constructionStages.towerId,
                    towerIds.filter((t): t is string => !!t),
                  )
                : sql`false`,
            )
          : undefined,
      ),
    )
    .orderBy(asc(constructionStages.position), asc(constructionStages.createdAt));
  return rows.map((r): StageRow => ({ ...r, linkedPaise: BigInt(r.linkedPaise) }));
}

async function updatesOf(
  tx: Tx,
  tenantId: string,
  projectId: string,
  opts: { sharedOnly?: boolean; towerId?: string | null; limit: number },
) {
  const rows = await tx
    .select({
      id: constructionUpdates.id,
      title: constructionUpdates.title,
      body: constructionUpdates.body,
      postedOn: constructionUpdates.postedOn,
      towerId: constructionUpdates.towerId,
      towerName: towers.name,
      stageId: constructionUpdates.stageId,
      stageName: constructionStages.name,
      sharedWithBuyers: constructionUpdates.sharedWithBuyers,
    })
    .from(constructionUpdates)
    .leftJoin(towers, eq(towers.id, constructionUpdates.towerId))
    .leftJoin(constructionStages, eq(constructionStages.id, constructionUpdates.stageId))
    .where(
      and(
        eq(constructionUpdates.projectId, projectId),
        opts.sharedOnly ? eq(constructionUpdates.sharedWithBuyers, true) : undefined,
        opts.towerId !== undefined
          ? opts.towerId
            ? or(isNull(constructionUpdates.towerId), eq(constructionUpdates.towerId, opts.towerId))
            : isNull(constructionUpdates.towerId)
          : undefined,
      ),
    )
    .orderBy(desc(constructionUpdates.postedOn), desc(constructionUpdates.createdAt))
    .limit(opts.limit);
  const photos = await filesFor(
    tx,
    tenantId,
    "construction_update",
    rows.map((r) => r.id),
  );
  return rows.map((r): UpdateRow => ({
    ...r,
    photos: photos.filter((p) => p.entityId === r.id).map((p) => ({ id: p.id })),
  }));
}

/** A project's Construction tab: stages (with installments waiting on each), updates, rules. */
export async function constructionView(tx: Tx, ctx: Subject, projectId: string) {
  const project = await projectRow(tx, projectId);
  const towerRows = await tx
    .select({ id: towers.id, name: towers.name })
    .from(towers)
    .where(eq(towers.projectId, projectId))
    .orderBy(asc(towers.position), asc(towers.name));
  const stages = await stagesOf(tx, projectId);
  return {
    project,
    towers: towerRows,
    stages,
    updates: await updatesOf(tx, ctx.tenantId, projectId, { limit: 40 }),
    progress: { done: stages.filter((s) => s.completedOn).length, total: stages.length },
    demandDays: await demandDays(tx),
  };
}

/** Stages a booking's installments can wait on: the project's, and its unit's tower's. */
export async function stagesForBooking(tx: Tx, booking: typeof bookings.$inferSelect) {
  const where = await bookingPlace(tx, booking);
  if (!where.projectId) return [];
  return (await stagesOf(tx, where.projectId, [where.towerId])).map((s) => ({
    id: s.id,
    name: s.towerName ? `${s.name} · ${s.towerName}` : s.name,
    completedOn: s.completedOn,
  }));
}

async function bookingPlace(tx: Tx, booking: typeof bookings.$inferSelect) {
  let towerId: string | null = null;
  let projectId = booking.projectId;
  if (booking.unitId) {
    const [u] = await tx
      .select({ towerId: units.towerId, projectId: units.projectId })
      .from(units)
      .where(eq(units.id, booking.unitId));
    towerId = u?.towerId ?? null;
    projectId = projectId ?? u?.projectId ?? null;
  }
  return { projectId, towerId };
}

// ---- Stages ---------------------------------------------------------------------------------------

export const stageInput = z.object({
  id: z.uuid().optional(),
  projectId: z.uuid(),
  towerId: z.uuid().nullable().default(null),
  name: freeText(80).pipe(z.string().min(1, "Name the stage, e.g. Slab 5.")),
  plannedOn: optDay,
});

export async function saveStage(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof stageInput>,
) {
  await projectRow(tx, input.projectId);
  const towerId = await towerOf(tx, input.projectId, input.towerId);
  if (input.id) {
    const before = await stageRow(tx, input.id);
    if (before.projectId !== input.projectId) throw new NotFoundError();
    await tx
      .update(constructionStages)
      .set({ name: input.name, towerId, plannedOn: input.plannedOn })
      .where(eq(constructionStages.id, before.id));
    await record(tx, actor, {
      action: "construction.stage.update",
      entityType: "construction_stage",
      entityId: before.id,
      before: { name: before.name, towerId: before.towerId, plannedOn: before.plannedOn },
      after: { name: input.name, towerId, plannedOn: input.plannedOn },
    });
    return { id: before.id };
  }
  const [{ n }] = (await tx
    .select({ n: sql<number>`coalesce(max(${constructionStages.position}) + 1, 0)::int` })
    .from(constructionStages)
    .where(eq(constructionStages.projectId, input.projectId))) as [{ n: number }];
  const id = uuidv7();
  await tx.insert(constructionStages).values({
    id,
    tenantId: ctx.tenantId,
    projectId: input.projectId,
    towerId,
    name: input.name,
    position: n,
    plannedOn: input.plannedOn,
    createdBy: ctx.userId,
  });
  await record(tx, actor, {
    action: "construction.stage.create",
    entityType: "construction_stage",
    entityId: id,
    after: { projectId: input.projectId, towerId, name: input.name, plannedOn: input.plannedOn },
  });
  return { id };
}

/** Move a stage one place up or down in its project's order. */
export async function moveStage(
  tx: Tx,
  actor: AuditActor,
  input: { stageId: string; direction: "up" | "down" },
) {
  const s = await stageRow(tx, input.stageId);
  const all = await tx
    .select({ id: constructionStages.id, position: constructionStages.position })
    .from(constructionStages)
    .where(eq(constructionStages.projectId, s.projectId))
    .orderBy(asc(constructionStages.position), asc(constructionStages.createdAt));
  const i = all.findIndex((x) => x.id === s.id);
  const j = input.direction === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= all.length) return { moved: false };
  const order = all.map((x) => x.id);
  [order[i], order[j]] = [order[j]!, order[i]!];
  for (const [pos, id] of order.entries())
    await tx.update(constructionStages).set({ position: pos }).where(eq(constructionStages.id, id));
  await record(tx, actor, {
    action: "construction.stage.move",
    entityType: "construction_stage",
    entityId: s.id,
    after: { direction: input.direction },
  });
  return { moved: true };
}

export async function deleteStage(tx: Tx, actor: AuditActor, stageId: string) {
  const s = await stageRow(tx, stageId);
  if (s.completedOn)
    throw new ValidationError("This stage is done. Mark it not done first if it was a mistake.");
  const [{ n }] = (await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(bookingPayments)
    .where(eq(bookingPayments.stageId, s.id))) as [{ n: number }];
  if (n)
    throw new ValidationError(
      "Installments are waiting on this stage. Link them to another stage first.",
    );
  await tx.delete(constructionStages).where(eq(constructionStages.id, s.id));
  await record(tx, actor, {
    action: "construction.stage.delete",
    entityType: "construction_stage",
    entityId: s.id,
    before: { name: s.name, projectId: s.projectId, towerId: s.towerId },
  });
  return { id: s.id };
}

export const completeStageInput = z.object({ stageId: z.uuid(), completedOn: day });

/**
 * Mark a stage done. Every installment waiting on it (no due date yet, not fully paid, booking not
 * cancelled) becomes due `demand_due_days` after the completion day; each buyer's lead gets a
 * "demand raised" history line, and payment reminders (M21) take it from there.
 */
export async function completeStage(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof completeStageInput>,
  now: Date,
) {
  const s = await stageRow(tx, input.stageId);
  if (s.completedOn) throw new ValidationError("This stage is already done.");
  if (input.completedOn > istDateKey(now))
    throw new ValidationError("The day it was done can't be in the future.", {
      completedOn: ["The day it was done can't be in the future."],
    });
  const project = await projectRow(tx, s.projectId);
  await tx
    .update(constructionStages)
    .set({ completedOn: input.completedOn })
    .where(eq(constructionStages.id, s.id));
  const dueOn = addDays(input.completedOn, await demandDays(tx));
  const waiting = await tx
    .select({
      id: bookingPayments.id,
      label: bookingPayments.label,
      amountPaise: bookingPayments.amountPaise,
      bookingId: bookingPayments.bookingId,
      leadId: bookings.leadId,
    })
    .from(bookingPayments)
    .innerJoin(bookings, eq(bookings.id, bookingPayments.bookingId))
    .where(
      and(
        eq(bookingPayments.stageId, s.id),
        isNull(bookingPayments.dueOn),
        ne(bookings.stage, "cancelled"),
        sql`${bookingPayments.receivedPaise} < ${bookingPayments.amountPaise}`,
      ),
    );
  if (waiting.length)
    await tx
      .update(bookingPayments)
      .set({ dueOn, demandedOn: input.completedOn })
      .where(
        inArray(
          bookingPayments.id,
          waiting.map((w) => w.id),
        ),
      );
  for (const w of waiting)
    await addActivity(tx, ctx.tenantId, w.leadId, ctx.userId, "demand", {
      event: "raised",
      stage: s.name,
      project: project.name,
      label: w.label,
      amountPaise: w.amountPaise.toString(),
      dueOn,
      paymentId: w.id,
      bookingId: w.bookingId,
    });
  await record(tx, actor, {
    action: "construction.stage.complete",
    entityType: "construction_stage",
    entityId: s.id,
    after: {
      completedOn: input.completedOn,
      dueOn,
      demanded: waiting.length,
      bookings: new Set(waiting.map((w) => w.bookingId)).size,
    },
  });
  return { demanded: waiting.length, dueOn };
}

/**
 * Undo "done" (a mistake). Installments it made due go back to waiting, unless money has already
 * come in against them.
 */
export async function reopenStage(tx: Tx, actor: AuditActor, stageId: string) {
  const s = await stageRow(tx, stageId);
  if (!s.completedOn) return { reopened: 0 };
  await tx
    .update(constructionStages)
    .set({ completedOn: null })
    .where(eq(constructionStages.id, s.id));
  const back = await tx
    .update(bookingPayments)
    .set({ dueOn: null, demandedOn: null })
    .where(
      and(
        eq(bookingPayments.stageId, s.id),
        isNotNull(bookingPayments.demandedOn),
        eq(bookingPayments.receivedPaise, 0n),
      ),
    )
    .returning({ id: bookingPayments.id });
  await record(tx, actor, {
    action: "construction.stage.reopen",
    entityType: "construction_stage",
    entityId: s.id,
    before: { completedOn: s.completedOn },
    after: { completedOn: null, undemanded: back.length },
  });
  return { reopened: back.length };
}

/**
 * When an installment is linked to a stage (booking payment schedule): the stage must be the
 * booking's project's (or its unit's tower's). If the stage is already done and no date was
 * given, the installment is due now, as if it had been waiting.
 */
export async function resolvePaymentStage(
  tx: Tx,
  booking: typeof bookings.$inferSelect,
  stageId: string | null,
  dueOn: string | null,
) {
  if (!stageId) return { stageId: null, dueOn, demandedOn: null };
  const options = await stagesForBooking(tx, booking);
  const s = options.find((o) => o.id === stageId);
  if (!s)
    throw new ValidationError("Pick a stage of this booking's project.", {
      stageId: ["Pick a stage of this booking's project."],
    });
  if (!dueOn && s.completedOn)
    return {
      stageId,
      dueOn: addDays(s.completedOn, await demandDays(tx)),
      demandedOn: s.completedOn,
    };
  return { stageId, dueOn, demandedOn: null };
}

// ---- Updates and photos ---------------------------------------------------------------------------

export const updateInput = z.object({
  id: z.uuid().optional(),
  projectId: z.uuid(),
  towerId: z.uuid().nullable().default(null),
  stageId: z.uuid().nullable().default(null),
  title: freeText(120).pipe(z.string().min(1, "Add a short title, e.g. Slab 5 cast.")),
  body: freeText(2000)
    .transform((v) => v || null)
    .nullable()
    .default(null),
  postedOn: day,
  sharedWithBuyers: z.boolean().default(true),
});

export async function saveUpdate(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof updateInput>,
  now: Date,
) {
  await projectRow(tx, input.projectId);
  const towerId = await towerOf(tx, input.projectId, input.towerId);
  if (input.stageId) {
    const st = await stageRow(tx, input.stageId);
    if (st.projectId !== input.projectId)
      throw new ValidationError("Pick a stage of this project.", {
        stageId: ["Pick a stage of this project."],
      });
  }
  if (input.postedOn > istDateKey(now))
    throw new ValidationError("The date can't be in the future.", {
      postedOn: ["The date can't be in the future."],
    });
  const values = {
    towerId,
    stageId: input.stageId,
    title: input.title,
    body: input.body,
    postedOn: input.postedOn,
    sharedWithBuyers: input.sharedWithBuyers,
  };
  const audit = { ...values, body: undefined, bodyChars: input.body?.length ?? 0 };
  if (input.id) {
    const [before] = await tx
      .select()
      .from(constructionUpdates)
      .where(
        and(
          eq(constructionUpdates.id, input.id),
          eq(constructionUpdates.projectId, input.projectId),
        ),
      );
    if (!before) throw new NotFoundError();
    await tx.update(constructionUpdates).set(values).where(eq(constructionUpdates.id, before.id));
    await record(tx, actor, {
      action: "construction.update.update",
      entityType: "construction_update",
      entityId: before.id,
      before: { title: before.title, sharedWithBuyers: before.sharedWithBuyers },
      after: audit,
    });
    return { id: before.id };
  }
  const id = uuidv7();
  await tx.insert(constructionUpdates).values({
    id,
    tenantId: ctx.tenantId,
    projectId: input.projectId,
    createdBy: ctx.userId,
    ...values,
  });
  await record(tx, actor, {
    action: "construction.update.create",
    entityType: "construction_update",
    entityId: id,
    after: { projectId: input.projectId, ...audit },
  });
  return { id };
}

async function updateRow(tx: Tx, id: string) {
  const [u] = await tx.select().from(constructionUpdates).where(eq(constructionUpdates.id, id));
  if (!u) throw new NotFoundError();
  return u;
}

export async function deleteUpdate(tx: Tx, ctx: Subject, actor: AuditActor, id: string) {
  const u = await updateRow(tx, id);
  const photos = await filesFor(tx, ctx.tenantId, "construction_update", [u.id]);
  for (const p of photos) await discardAttachment(tx, ctx.tenantId, p.id);
  await tx.delete(constructionUpdates).where(eq(constructionUpdates.id, u.id));
  await record(tx, actor, {
    action: "construction.update.delete",
    entityType: "construction_update",
    entityId: u.id,
    before: { title: u.title, projectId: u.projectId, photos: photos.length },
  });
  return { id: u.id };
}

/** Add a site photo (JPG, PNG or WEBP, up to 4 MB) to an update; up to six per update. */
export async function addPhoto(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: { updateId: string; file: File },
) {
  const u = await updateRow(tx, input.updateId);
  if ((await filesFor(tx, ctx.tenantId, "construction_update", [u.id])).length >= MAX_PHOTOS)
    throw new ValidationError(`Up to ${MAX_PHOTOS} photos per update.`);
  const head = new Uint8Array(await input.file.slice(0, 64).arrayBuffer());
  const t = sniffType(head);
  if (!t || !PHOTO_TYPES.includes(t))
    throw new ValidationError("Use a JPG, PNG or WEBP photo.", {
      file: ["Use a JPG, PNG or WEBP photo."],
    });
  const f = await storeAttachment(tx, ctx, {
    file: input.file,
    kind: "document",
    entityType: "construction_update",
    entityId: u.id,
  });
  await record(tx, actor, {
    action: "construction.photo.add",
    entityType: "construction_update",
    entityId: u.id,
    after: { attachmentId: f.id, contentType: f.contentType, sizeBytes: f.sizeBytes },
  });
  return { id: f.id };
}

export async function removePhoto(tx: Tx, ctx: Subject, actor: AuditActor, attachmentId: string) {
  const [a] = await tx
    .select({ id: attachments.id, entityId: attachments.entityId })
    .from(attachments)
    .where(
      and(
        eq(attachments.id, attachmentId),
        eq(attachments.entityType, "construction_update"),
        isNull(attachments.deletedAt),
      ),
    );
  if (!a) throw new NotFoundError();
  await discardAttachment(tx, ctx.tenantId, a.id);
  await record(tx, actor, {
    action: "construction.photo.remove",
    entityType: "construction_update",
    entityId: a.entityId,
    after: { attachmentId: a.id },
  });
  return { id: a.id };
}

/** A live site photo (for the staff photo route). */
export async function photoAttachment(tx: Tx, attachmentId: string) {
  const [a] = await tx
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.id, attachmentId),
        eq(attachments.entityType, "construction_update"),
        isNull(attachments.deletedAt),
      ),
    );
  return a ?? null;
}

// ---- Settings -------------------------------------------------------------------------------------

export const demandSettingsInput = z.object({ days: z.coerce.number().int().min(0).max(90) });

export async function saveDemandSettings(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof demandSettingsInput>,
) {
  const before = await demandDays(tx);
  await tx
    .insert(tenantSettings)
    .values({ tenantId: ctx.tenantId, demandDueDays: input.days })
    .onConflictDoUpdate({ target: tenantSettings.tenantId, set: { demandDueDays: input.days } });
  await record(tx, actor, {
    action: "settings.demand_days",
    entityType: "tenant_settings",
    entityId: ctx.tenantId,
    before: { days: before },
    after: { days: input.days },
  });
  return { days: input.days };
}

// ---- Buyer page and demand letter -----------------------------------------------------------------

export type BuyerConstruction = {
  stages: { name: string; plannedOn: string | null; completedOn: string | null }[];
  updates: Omit<UpdateRow, "sharedWithBuyers" | "towerId" | "stageId">[];
  progress: { done: number; total: number };
} | null;

/** What the buyer sees: their project's (and tower's) stages and the updates shared with buyers. */
export async function buyerConstruction(
  tx: Tx,
  tenantId: string,
  booking: typeof bookings.$inferSelect,
): Promise<BuyerConstruction> {
  const where = await bookingPlace(tx, booking);
  if (!where.projectId) return null;
  const stages = await stagesOf(tx, where.projectId, [where.towerId]);
  const updates = await updatesOf(tx, tenantId, where.projectId, {
    sharedOnly: true,
    towerId: where.towerId,
    limit: 12,
  });
  if (!stages.length && !updates.length) return null;
  return {
    stages: stages.map((s) => ({
      name: s.name,
      plannedOn: s.plannedOn,
      completedOn: s.completedOn,
    })),
    updates: updates.map(({ sharedWithBuyers: _s, towerId: _t, stageId: _st, ...u }) => u),
    progress: { done: stages.filter((s) => s.completedOn).length, total: stages.length },
  };
}

/** May this buyer's booking see this site photo? (shared update of its project and tower) */
export async function buyerMaySeePhoto(
  tx: Tx,
  booking: typeof bookings.$inferSelect,
  updateId: string,
) {
  const where = await bookingPlace(tx, booking);
  if (!where.projectId) return false;
  const [u] = await tx
    .select({ id: constructionUpdates.id })
    .from(constructionUpdates)
    .where(
      and(
        eq(constructionUpdates.id, updateId),
        eq(constructionUpdates.projectId, where.projectId),
        eq(constructionUpdates.sharedWithBuyers, true),
        where.towerId
          ? or(isNull(constructionUpdates.towerId), eq(constructionUpdates.towerId, where.towerId))
          : isNull(constructionUpdates.towerId),
      ),
    );
  return !!u;
}

/** The facts for a demand letter: a demanded installment of a booking the viewer can see. */
export async function demandForPdf(tx: Tx, ctx: Subject, paymentId: string) {
  const [p] = await tx.select().from(bookingPayments).where(eq(bookingPayments.id, paymentId));
  if (!p) throw new NotFoundError();
  const b = await getVisibleBooking(tx, ctx, p.bookingId);
  if (!p.stageId || !p.dueOn || !p.demandedOn) throw new NotFoundError();
  const s = await stageRow(tx, p.stageId);
  const [info] = await tx
    .select({
      buyerName: contacts.name,
      projectName: projects.name,
      reraNumber: projects.reraNumber,
      towerName: towers.name,
      unitNumber: units.unitNumber,
    })
    .from(bookings)
    .innerJoin(leads, eq(leads.id, bookings.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(projects, eq(projects.id, sql`coalesce(${bookings.projectId}, ${units.projectId})`))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(eq(bookings.id, b.id));
  const all = await tx
    .select({
      amountPaise: bookingPayments.amountPaise,
      receivedPaise: bookingPayments.receivedPaise,
      dueOn: bookingPayments.dueOn,
    })
    .from(bookingPayments)
    .where(eq(bookingPayments.bookingId, b.id));
  let receivedTotal = 0n;
  let overdue = 0n;
  for (const x of all) {
    receivedTotal += x.receivedPaise;
    if (x.dueOn && x.dueOn < p.dueOn && x.receivedPaise < x.amountPaise)
      overdue += x.amountPaise - x.receivedPaise;
  }
  return {
    bookingId: b.id,
    leadId: b.leadId,
    buyerName: info?.buyerName ?? "",
    projectName: info?.projectName ?? "",
    reraNumber: info?.reraNumber ?? null,
    towerName: info?.towerName ?? null,
    unitNumber: info?.unitNumber ?? null,
    agreementValuePaise: b.agreementValuePaise,
    stageName: s.name,
    completedOn: p.demandedOn,
    label: p.label,
    amountPaise: p.amountPaise,
    alreadyPaidPaise: p.receivedPaise,
    dueOn: p.dueOn,
    receivedTotalPaise: receivedTotal,
    earlierOverduePaise: overdue,
  };
}
