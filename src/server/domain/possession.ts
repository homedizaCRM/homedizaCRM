import "server-only";
import { and, asc, eq, gte, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { decryptOptional } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  bookings,
  contacts,
  leads,
  possessions,
  projects,
  snagItems,
  tenants,
  units,
  users,
  type Possession,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { PolicySubject } from "@/server/policy";
import { formatDate, istDateKey } from "@/lib/format";
import {
  CHECKLIST_ITEMS,
  checklistInput,
  checklistProgress,
  daysUntil,
  possessionStatus,
  reminderDue,
  snagRoom,
  snagText,
  type Checklist,
  type ChecklistItem,
  type PossessionStatus,
  type SnagStatus,
} from "@/lib/possession";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import { getVisibleBooking, visibleBooking } from "./bookings";
import { liveLink, liveSession, systemActor, type Meta } from "./buyer-portal";
import { addActivity, F } from "./leads";
import { notify } from "./notifications";
import { istHour, liveBuyerUrl, servicingConsent, type EmailOut } from "./payment-reminders";
import { shareTokenTenant } from "./matching";

/**
 * M42 possession and handover. A booking's possession date stays on `bookings.possession_on`;
 * `possessions` holds the rest (offer, inspection, checklist, keys, reminders sent) and
 * `snag_items` the things to fix. Staff need booking.read to see and booking.manage to change,
 * always inside the booking's scope. The buyer sees it on their page and can report snags.
 */

type Subject = PolicySubject & { tenantId: string };
const isoDate = z.iso.date();

/** A booking whose handover can be worked on: anything but cancelled. */
async function workableBooking(tx: Tx, ctx: Subject, bookingId: string) {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  if (b.stage === "cancelled") throw new ValidationError("This booking was cancelled.");
  return b;
}

async function rowFor(tx: Tx, bookingId: string): Promise<Possession | null> {
  const [p] = await tx
    .select()
    .from(possessions)
    .where(eq(possessions.bookingId, bookingId))
    .limit(1);
  return p ?? null;
}

/** The booking's possession row, made on first use. */
async function ensureRow(tx: Tx, tenantId: string, bookingId: string, by: string | null) {
  await tx
    .insert(possessions)
    .values({ id: uuidv7(), tenantId, bookingId, createdBy: by })
    .onConflictDoNothing();
  return (await rowFor(tx, bookingId))!;
}

async function openSnagCount(tx: Tx, bookingId: string) {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(snagItems)
    .where(and(eq(snagItems.bookingId, bookingId), eq(snagItems.status, "open")));
  return r?.n ?? 0;
}

// ---- Reading --------------------------------------------------------------------------------------

export type SnagView = {
  id: string;
  room: (typeof snagItems.$inferSelect)["room"];
  description: string;
  status: SnagStatus;
  source: (typeof snagItems.$inferSelect)["source"];
  reportedByName: string | null;
  fixedOn: string | null;
  acceptedOn: string | null;
  createdAt: Date;
};

export type PossessionView = {
  bookingId: string;
  possessionOn: string | null;
  daysLeft: number | null;
  status: PossessionStatus;
  offerOn: string | null;
  inspectionOn: string | null;
  checklist: Checklist;
  progress: { done: number; total: number };
  handedOverOn: string | null;
  handedOverByName: string | null;
  keysCount: number | null;
  notes: string | null;
  reminded30On: string | null;
  reminded7On: string | null;
  snags: SnagView[];
  openSnags: number;
};

async function snagsOf(tx: Tx, bookingId: string): Promise<SnagView[]> {
  return tx
    .select({
      id: snagItems.id,
      room: snagItems.room,
      description: snagItems.description,
      status: snagItems.status,
      source: snagItems.source,
      reportedByName: users.name,
      fixedOn: snagItems.fixedOn,
      acceptedOn: snagItems.acceptedOn,
      createdAt: snagItems.createdAt,
    })
    .from(snagItems)
    .leftJoin(users, eq(users.id, snagItems.reportedBy))
    .where(eq(snagItems.bookingId, bookingId))
    .orderBy(
      sql`case ${snagItems.status} when 'open' then 0 when 'fixed' then 1 else 2 end`,
      asc(snagItems.createdAt),
    );
}

async function buildView(
  tx: Tx,
  booking: { id: string; possessionOn: string | null },
  today: string,
): Promise<PossessionView> {
  const p = await rowFor(tx, booking.id);
  const snags = await snagsOf(tx, booking.id);
  const openSnags = snags.filter((s) => s.status === "open").length;
  const [by] = p?.handedOverBy
    ? await tx.select({ name: users.name }).from(users).where(eq(users.id, p.handedOverBy))
    : [];
  const checklist = p?.checklist ?? {};
  return {
    bookingId: booking.id,
    possessionOn: booking.possessionOn,
    daysLeft: booking.possessionOn ? daysUntil(booking.possessionOn, today) : null,
    status: possessionStatus({
      possessionOn: booking.possessionOn,
      offerOn: p?.offerOn ?? null,
      handedOverOn: p?.handedOverOn ?? null,
      openSnags,
    }),
    offerOn: p?.offerOn ?? null,
    inspectionOn: p?.inspectionOn ?? null,
    checklist,
    progress: checklistProgress(checklist),
    handedOverOn: p?.handedOverOn ?? null,
    handedOverByName: by?.name ?? null,
    keysCount: p?.keysCount ?? null,
    notes: p?.notes ?? null,
    reminded30On: p?.reminded30On ?? null,
    reminded7On: p?.reminded7On ?? null,
    snags,
    openSnags,
  };
}

/** The booking's possession panel. Not found outside the reader's booking scope. */
export async function possessionView(tx: Tx, ctx: Subject, bookingId: string, now = new Date()) {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  return buildView(tx, b, istDateKey(now));
}

export type PossessionRow = {
  bookingId: string;
  leadId: string;
  buyerName: string;
  projectName: string | null;
  unitNumber: string | null;
  ownerName: string | null;
  possessionOn: string | null;
  daysLeft: number | null;
  status: PossessionStatus;
  openSnags: number;
  progress: { done: number; total: number };
};

export const POSSESSION_WINDOW_DAYS = 90;

/**
 * Bookings to work on: possession due within 90 days or already past and not handed over, or
 * with open snags (even after the keys). Soonest first; within the reader's booking scope.
 */
export async function possessionList(tx: Tx, ctx: Subject, now = new Date()) {
  const today = istDateKey(now);
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + POSSESSION_WINDOW_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const open = sql<number>`(select count(*)::int from snag_items s where s.booking_id = "bookings"."id" and s.status = 'open')`;
  const rows = await tx
    .select({
      bookingId: bookings.id,
      leadId: bookings.leadId,
      buyerName: contacts.name,
      projectName: projects.name,
      unitNumber: units.unitNumber,
      ownerName: users.name,
      possessionOn: bookings.possessionOn,
      offerOn: possessions.offerOn,
      handedOverOn: possessions.handedOverOn,
      checklist: possessions.checklist,
      openSnags: open,
    })
    .from(bookings)
    .innerJoin(leads, eq(leads.id, bookings.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(projects, eq(projects.id, sql`coalesce(${bookings.projectId}, ${units.projectId})`))
    .leftJoin(users, eq(users.id, bookings.ownerId))
    .leftJoin(possessions, eq(possessions.bookingId, bookings.id))
    .where(
      and(
        visibleBooking(ctx),
        notInArray(bookings.stage, ["tentative", "cancelled"]),
        or(
          and(
            isNull(possessions.handedOverOn),
            sql`${bookings.possessionOn} is not null`,
            lte(bookings.possessionOn, until),
          ),
          sql`${open} > 0`,
        ),
      ),
    )
    .orderBy(asc(bookings.possessionOn))
    .limit(200);
  return rows.map((r): PossessionRow => ({
    bookingId: r.bookingId,
    leadId: r.leadId,
    buyerName: r.buyerName,
    projectName: r.projectName,
    unitNumber: r.unitNumber,
    ownerName: r.ownerName,
    possessionOn: r.possessionOn,
    daysLeft: r.possessionOn ? daysUntil(r.possessionOn, today) : null,
    status: possessionStatus({
      possessionOn: r.possessionOn,
      offerOn: r.offerOn,
      handedOverOn: r.handedOverOn,
      openSnags: r.openSnags,
    }),
    openSnags: r.openSnags,
    progress: checklistProgress(r.checklist ?? {}),
  }));
}

/** M42: the Possession tab's numbers, in the reader's booking scope. */
export async function possessionKpis(
  tx: Tx,
  ctx: Subject,
  rows: PossessionRow[],
  now = new Date(),
) {
  const today = istDateKey(now);
  const pending = rows.filter((r) => r.status !== "handed_over");
  const [h] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(possessions)
    .innerJoin(bookings, eq(bookings.id, possessions.bookingId))
    .where(and(visibleBooking(ctx), gte(possessions.handedOverOn, `${today.slice(0, 7)}-01`)));
  return {
    due: pending.filter((r) => r.daysLeft !== null).length,
    week: pending.filter((r) => r.daysLeft !== null && r.daysLeft <= 7).length,
    snags: rows.reduce((n, r) => n + r.openSnags, 0),
    handed: h?.n ?? 0,
  };
}

// ---- Staff changes --------------------------------------------------------------------------------

export const possessionInput = z.object({
  bookingId: z.uuid(),
  possessionOn: isoDate.nullable(),
  offerOn: isoDate.nullable(),
  inspectionOn: isoDate.nullable(),
  notes: freeText(2000).nullable(),
});

export async function savePossession(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.infer<typeof possessionInput>,
) {
  const b = await workableBooking(tx, ctx, input.bookingId);
  const p = await ensureRow(tx, ctx.tenantId, b.id, actor.userId);
  const notes = input.notes?.trim() || null;
  const dateMoved = b.possessionOn !== input.possessionOn;
  if (dateMoved)
    await tx
      .update(bookings)
      .set({ possessionOn: input.possessionOn, updatedAt: new Date() })
      .where(eq(bookings.id, b.id));
  await tx
    .update(possessions)
    .set({
      offerOn: input.offerOn,
      inspectionOn: input.inspectionOn,
      notes,
      // A new date gets fresh reminders.
      ...(dateMoved ? { reminded30On: null, reminded7On: null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(possessions.id, p.id));
  await record(tx, actor, {
    action: "possession.update",
    entityType: "booking",
    entityId: b.id,
    before: {
      possessionOn: b.possessionOn,
      offerOn: p.offerOn,
      inspectionOn: p.inspectionOn,
      notesChars: p.notes?.length ?? 0,
    },
    after: {
      possessionOn: input.possessionOn,
      offerOn: input.offerOn,
      inspectionOn: input.inspectionOn,
      notesChars: notes?.length ?? 0,
    },
  });
  return { ok: true as const };
}

export const checklistItemInput = z.object({
  bookingId: z.uuid(),
  item: z.enum(CHECKLIST_ITEMS),
  doneOn: isoDate.nullable(),
});

export async function setChecklistItem(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.infer<typeof checklistItemInput>,
) {
  const b = await workableBooking(tx, ctx, input.bookingId);
  const p = await ensureRow(tx, ctx.tenantId, b.id, actor.userId);
  const next: Checklist = { ...p.checklist };
  if (input.doneOn) next[input.item] = input.doneOn;
  else delete next[input.item];
  const parsed = checklistInput.parse(next);
  const clean = Object.fromEntries(
    Object.entries(parsed).filter((e): e is [ChecklistItem, string] => typeof e[1] === "string"),
  ) as Checklist;
  await tx
    .update(possessions)
    .set({ checklist: clean, updatedAt: new Date() })
    .where(eq(possessions.id, p.id));
  await record(tx, actor, {
    action: "possession.checklist",
    entityType: "booking",
    entityId: b.id,
    before: { [input.item]: p.checklist[input.item] ?? null },
    after: { [input.item]: input.doneOn },
  });
  return { ok: true as const };
}

export const handOverInput = z.object({
  bookingId: z.uuid(),
  handedOverOn: isoDate,
  keysCount: z.number().int().min(0).max(50).nullable(),
});

/**
 * Keys handed to the buyer: the handover date, the keys tick on the checklist, the booking's
 * stage moves to possession, and the lead's timeline says so.
 */
export async function handOver(
  tx: Tx,
  ctx: Subject & { userId: string },
  actor: AuditActor,
  input: z.infer<typeof handOverInput>,
  now = new Date(),
) {
  const b = await workableBooking(tx, ctx, input.bookingId);
  if (input.handedOverOn > istDateKey(now))
    throw new ValidationError("The handover date can't be in the future.");
  const p = await ensureRow(tx, ctx.tenantId, b.id, actor.userId);
  if (p.handedOverOn) throw new ValidationError("The keys were already handed over.");
  await tx
    .update(possessions)
    .set({
      handedOverOn: input.handedOverOn,
      handedOverBy: ctx.userId,
      keysCount: input.keysCount,
      checklist: { ...p.checklist, keys: input.handedOverOn },
      updatedAt: now,
    })
    .where(eq(possessions.id, p.id));
  if (b.stage !== "possession")
    await tx
      .update(bookings)
      .set({ stage: "possession", updatedAt: now })
      .where(eq(bookings.id, b.id));
  const openSnags = await openSnagCount(tx, b.id);
  await addActivity(tx, ctx.tenantId, b.leadId, ctx.userId, "possession", {
    event: "handed_over",
    bookingId: b.id,
    on: input.handedOverOn,
    openSnags,
  });
  await record(tx, actor, {
    action: "possession.hand_over",
    entityType: "booking",
    entityId: b.id,
    before: { stage: b.stage, handedOverOn: null },
    after: {
      stage: "possession",
      handedOverOn: input.handedOverOn,
      keysCount: input.keysCount,
      openSnags,
    },
  });
  return { ok: true as const, openSnags };
}

/** Undo a handover recorded by mistake. The booking's stage is left for staff to set. */
export async function undoHandOver(tx: Tx, ctx: Subject, actor: AuditActor, bookingId: string) {
  const b = await workableBooking(tx, ctx, bookingId);
  const p = await rowFor(tx, b.id);
  if (!p?.handedOverOn) throw new ValidationError("The keys haven't been handed over.");
  const checklist: Checklist = { ...p.checklist };
  delete checklist.keys;
  await tx
    .update(possessions)
    .set({
      handedOverOn: null,
      handedOverBy: null,
      keysCount: null,
      checklist,
      updatedAt: new Date(),
    })
    .where(eq(possessions.id, p.id));
  await record(tx, actor, {
    action: "possession.undo_hand_over",
    entityType: "booking",
    entityId: b.id,
    before: { handedOverOn: p.handedOverOn, keysCount: p.keysCount },
    after: { handedOverOn: null },
  });
  return { ok: true as const };
}

export const snagInput = z.object({
  bookingId: z.uuid(),
  room: snagRoom,
  description: snagText,
});

export const MAX_SNAGS = 200;

async function insertSnag(
  tx: Tx,
  tenantId: string,
  bookingId: string,
  input: { room: z.infer<typeof snagRoom>; description: string },
  reportedBy: string | null,
) {
  const [n] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(snagItems)
    .where(eq(snagItems.bookingId, bookingId));
  if ((n?.n ?? 0) >= MAX_SNAGS) throw new ValidationError("This flat already has 200 snags.");
  const id = uuidv7();
  await tx.insert(snagItems).values({
    id,
    tenantId,
    bookingId,
    room: input.room,
    description: input.description.trim(),
    source: reportedBy ? "staff" : "buyer",
    reportedBy,
  });
  return id;
}

export async function addSnag(
  tx: Tx,
  ctx: Subject & { userId: string },
  actor: AuditActor,
  input: z.infer<typeof snagInput>,
) {
  const b = await workableBooking(tx, ctx, input.bookingId);
  const id = await insertSnag(tx, ctx.tenantId, b.id, input, ctx.userId);
  await record(tx, actor, {
    action: "snag.create",
    entityType: "booking",
    entityId: b.id,
    after: { snagId: id, room: input.room, source: "staff", chars: input.description.length },
  });
  return { id };
}

export const snagStatusInput = z.object({
  snagId: z.uuid(),
  status: z.enum(["open", "fixed", "accepted"]),
});

async function visibleSnag(tx: Tx, ctx: Subject, snagId: string) {
  const [s] = await tx.select().from(snagItems).where(eq(snagItems.id, snagId)).limit(1);
  if (!s) throw new NotFoundError();
  const b = await workableBooking(tx, ctx, s.bookingId);
  return { s, b };
}

function statusPatch(status: SnagStatus, today: string, by: string | null, fixedOn: string | null) {
  return status === "open"
    ? { status, fixedOn: null, fixedBy: null, acceptedOn: null }
    : status === "fixed"
      ? { status, fixedOn: today, fixedBy: by, acceptedOn: null }
      : { status, fixedOn: fixedOn ?? today, acceptedOn: today };
}

export async function setSnagStatus(
  tx: Tx,
  ctx: Subject & { userId: string },
  actor: AuditActor,
  input: z.infer<typeof snagStatusInput>,
  now = new Date(),
) {
  const { s, b } = await visibleSnag(tx, ctx, input.snagId);
  if (s.status === input.status) return { ok: true as const };
  await tx
    .update(snagItems)
    .set({ ...statusPatch(input.status, istDateKey(now), ctx.userId, s.fixedOn), updatedAt: now })
    .where(eq(snagItems.id, s.id));
  if (input.status === "fixed")
    await addActivity(tx, ctx.tenantId, b.leadId, ctx.userId, "possession", {
      event: "snag_fixed",
      bookingId: b.id,
      room: s.room,
    });
  await record(tx, actor, {
    action: "snag.status",
    entityType: "booking",
    entityId: b.id,
    before: { snagId: s.id, status: s.status },
    after: { snagId: s.id, status: input.status },
  });
  return { ok: true as const };
}

export async function deleteSnag(tx: Tx, ctx: Subject, actor: AuditActor, snagId: string) {
  const { s, b } = await visibleSnag(tx, ctx, snagId);
  await tx.delete(snagItems).where(eq(snagItems.id, s.id));
  await record(tx, actor, {
    action: "snag.delete",
    entityType: "booking",
    entityId: b.id,
    before: { snagId: s.id, room: s.room, status: s.status, source: s.source },
  });
  return { ok: true as const };
}

// ---- The buyer (public page) ----------------------------------------------------------------------

export type BuyerPossession = {
  possessionOn: string | null;
  daysLeft: number | null;
  status: PossessionStatus;
  offerOn: string | null;
  inspectionOn: string | null;
  handedOverOn: string | null;
  progress: { done: number; total: number };
  checklist: Checklist;
  snags: {
    id: string;
    room: SnagView["room"];
    description: string;
    status: SnagStatus;
    fromBuyer: boolean;
    fixedOn: string | null;
  }[];
};

/** What the buyer's page shows: no staff names, no notes. */
export async function buyerPossession(
  tx: Tx,
  booking: { id: string; possessionOn: string | null },
  now: Date,
): Promise<BuyerPossession> {
  const v = await buildView(tx, booking, istDateKey(now));
  return {
    possessionOn: v.possessionOn,
    daysLeft: v.daysLeft,
    status: v.status,
    offerOn: v.offerOn,
    inspectionOn: v.inspectionOn,
    handedOverOn: v.handedOverOn,
    progress: v.progress,
    checklist: v.checklist,
    snags: v.snags.map((s) => ({
      id: s.id,
      room: s.room,
      description: s.description,
      status: s.status,
      fromBuyer: s.source === "buyer",
      fixedOn: s.fixedOn,
    })),
  };
}

type BuyerScope = {
  tx: Tx;
  tenantId: string;
  bookingId: string;
  leadId: string;
  ownerId: string | null;
  linkId: string;
};

/** Runs `fn` only for a live link with a good session; the booking is the link's own. */
async function withBuyer<T>(
  token: string,
  session: string | null,
  now: Date,
  fn: (s: BuyerScope) => Promise<T>,
): Promise<T | null> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const found = await liveLink(tx, tenantId, token);
    if (!found) return null;
    if (!(await liveSession(tx, tenantId, found.link.id, session, now))) return null;
    const [b] = await tx
      .select({ id: bookings.id, leadId: bookings.leadId, ownerId: bookings.ownerId })
      .from(bookings)
      .where(and(eq(bookings.id, found.link.bookingId), ne(bookings.stage, "cancelled")))
      .limit(1);
    if (!b) return null;
    return fn({
      tx,
      tenantId,
      bookingId: b.id,
      leadId: b.leadId,
      ownerId: b.ownerId,
      linkId: found.link.id,
    });
  });
}

export const buyerSnagInput = z.object({ room: snagRoom, description: snagText });

export type BuyerSnagResult = { ok: true } | { ok: false; reason: "gone" };

/** The buyer reports a snag from their page; the booking's agent is told. */
export async function buyerReportSnag(
  token: string,
  session: string | null,
  input: z.infer<typeof buyerSnagInput>,
  meta: Meta,
  now = new Date(),
): Promise<BuyerSnagResult> {
  const r = await withBuyer(token, session, now, async (s) => {
    const [n] = await s.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(snagItems)
      .where(
        and(
          eq(snagItems.bookingId, s.bookingId),
          eq(snagItems.source, "buyer"),
          gte(snagItems.createdAt, new Date(now.getTime() - 86_400_000)),
        ),
      );
    if ((n?.n ?? 0) >= 30)
      throw new ValidationError("You've sent a lot today. Your agent will be in touch.");
    const id = await insertSnag(s.tx, s.tenantId, s.bookingId, input, null);
    await record(s.tx, systemActor(s.tenantId, meta), {
      action: "snag.create",
      entityType: "booking",
      entityId: s.bookingId,
      after: { snagId: id, room: input.room, source: "buyer", linkId: s.linkId },
    });
    await addActivity(s.tx, s.tenantId, s.leadId, null, "possession", {
      event: "snag_reported",
      bookingId: s.bookingId,
      room: input.room,
    });
    await notify(s.tx, s.tenantId, [s.ownerId], "snag_reported", s.leadId, {
      bookingId: s.bookingId,
      detail: input.room,
    });
    return { ok: true as const };
  });
  return r ?? { ok: false, reason: "gone" };
}

/** The buyer confirms a fixed snag is done. */
export async function buyerAcceptSnag(
  token: string,
  session: string | null,
  snagId: string,
  meta: Meta,
  now = new Date(),
): Promise<BuyerSnagResult> {
  const r = await withBuyer(token, session, now, async (s) => {
    const [snag] = await s.tx
      .select()
      .from(snagItems)
      .where(and(eq(snagItems.id, snagId), eq(snagItems.bookingId, s.bookingId)))
      .limit(1);
    if (!snag || snag.status !== "fixed") return null;
    await s.tx
      .update(snagItems)
      .set({ status: "accepted", acceptedOn: istDateKey(now), updatedAt: now })
      .where(eq(snagItems.id, snag.id));
    await record(s.tx, systemActor(s.tenantId, meta), {
      action: "snag.status",
      entityType: "booking",
      entityId: s.bookingId,
      before: { snagId: snag.id, status: "fixed" },
      after: { snagId: snag.id, status: "accepted", by: "buyer", linkId: s.linkId },
    });
    return { ok: true as const };
  });
  return r ?? { ok: false, reason: "gone" };
}

// ---- Reminders ------------------------------------------------------------------------------------

/**
 * Daily, for every booking with a possession date not yet handed over: 30 and 7 days before,
 * tell the booking's agent (a notification) and, unless the booking's buyer reminders are paused,
 * email the buyer when they gave servicing consent and an email is on file. Each reminder goes
 * once per date; moving the date resets them. Emails are sent after the commit.
 */
export async function sweepPossessionReminders(
  tenantId: string,
  now = new Date(),
  opts: { send?: (emails: EmailOut[]) => Promise<void> } = {},
) {
  // Daytime only (9 am to 8 pm IST), like payment reminders.
  const hour = istHour(now);
  if (hour < 9 || hour >= 20) return { staff: 0, emailed: 0 };
  const today = istDateKey(now);
  const out = await withTenant({ tenantId }, async (tx) => {
    const res = { staff: 0, emails: [] as EmailOut[] };
    const rows = await tx
      .select({
        booking: bookings,
        p: possessions,
        contactId: contacts.id,
        buyerName: contacts.name,
        emailEnc: contacts.emailEnc,
        anonymizedAt: contacts.anonymizedAt,
        projectName: projects.name,
        unitNumber: units.unitNumber,
        agentName: users.name,
      })
      .from(bookings)
      .innerJoin(leads, eq(leads.id, bookings.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .leftJoin(units, eq(units.id, bookings.unitId))
      .leftJoin(projects, eq(projects.id, sql`coalesce(${bookings.projectId}, ${units.projectId})`))
      .leftJoin(users, eq(users.id, bookings.ownerId))
      .leftJoin(possessions, eq(possessions.bookingId, bookings.id))
      .where(
        and(
          notInArray(bookings.stage, ["tentative", "cancelled"]),
          sql`${bookings.possessionOn} is not null`,
          gte(bookings.possessionOn, today),
          isNull(possessions.handedOverOn),
        ),
      );
    if (!rows.length) return res;
    const actor: AuditActor = {
      tenantId,
      userId: null,
      kind: "system",
      requestId: "job:possession-reminders",
    };
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    for (const r of rows) {
      const due = reminderDue(r.booking.possessionOn, today, {
        r30: r.p?.reminded30On ?? null,
        r7: r.p?.reminded7On ?? null,
      });
      if (!due) continue;
      const p = r.p ?? (await ensureRow(tx, tenantId, r.booking.id, null));
      await tx
        .update(possessions)
        .set(due === 30 ? { reminded30On: today } : { reminded7On: today })
        .where(eq(possessions.id, p.id));
      const flat = [r.projectName, r.unitNumber].filter(Boolean).join(" · ");
      const days = daysUntil(r.booking.possessionOn!, today);
      await notify(tx, tenantId, [r.booking.ownerId], "possession_due", r.booking.leadId, {
        bookingId: r.booking.id,
        detail: [flat, formatDate(r.booking.possessionOn!)].filter(Boolean).join(" · "),
        days,
      });
      if (r.booking.ownerId) res.staff++;
      let emailed = false;
      if (!r.booking.remindersPausedAt && !r.anonymizedAt) {
        const to = await decryptOptional(tx, tenantId, F.email, r.emailEnc);
        if (to && (await servicingConsent(tx, r.contactId))) {
          const link = await liveBuyerUrl(tx, tenantId, r.booking.id);
          const open = await openSnagCount(tx, r.booking.id);
          res.emails.push({
            to,
            subject: `Your home${flat ? ` at ${flat}` : ""}: possession on ${formatDate(r.booking.possessionOn!)}`,
            text: [
              `Dear ${r.buyerName},`,
              "",
              `Your possession date${flat ? ` for ${flat}` : ""} is ${formatDate(r.booking.possessionOn!)}, ${days === 0 ? "today" : `in ${days} days`}.`,
              "",
              "Before the keys, it helps to walk the flat and note anything to fix (a snag list). We'll follow each one up with the developer.",
              ...(open ? ["", `${open} snag${open === 1 ? " is" : "s are"} still open.`] : []),
              ...(link ? ["", `See the checklist and report snags on your page: ${link}`] : []),
              "",
              `${r.agentName ?? "Your relationship manager"}, ${firm?.name ?? ""}`.trim(),
            ].join("\n"),
          });
          emailed = true;
        }
      }
      await record(tx, actor, {
        action: "possession.remind",
        entityType: "booking",
        entityId: r.booking.id,
        after: { days: due, emailed },
      });
    }
    return res;
  });
  const send =
    opts.send ??
    (async (emails: EmailOut[]) => {
      if (!emails.length) return;
      const { sendEmail } = await import("@/server/notify");
      for (const e of emails)
        await sendEmail(e).catch((err: unknown) =>
          console.error("[possession] email failed", err instanceof Error ? err.name : "unknown"),
        );
    });
  await send(out.emails);
  return { staff: out.staff, emailed: out.emails.length };
}

/** Count of possessions within the window, for a Bookings tab badge. */
export async function possessionCount(tx: Tx, ctx: Subject, now = new Date()) {
  return (await possessionList(tx, ctx, now)).length;
}

// ---- Erasure --------------------------------------------------------------------------------------

export const ERASED_SNAG = "Removed on request";

/**
 * DPDP erasure of a buyer (their leads): snags they wrote lose their words (the room and status
 * stay, for the firm's follow-up with the developer), and the handover notes are cleared.
 */
export async function erasePossessionText(tx: Tx, leadIds: string[]) {
  const bookingIds = (
    await tx.select({ id: bookings.id }).from(bookings).where(inArray(bookings.leadId, leadIds))
  ).map((b) => b.id);
  if (!bookingIds.length) return 0;
  const cleared = await tx
    .update(snagItems)
    .set({ description: ERASED_SNAG, updatedAt: new Date() })
    .where(and(inArray(snagItems.bookingId, bookingIds), eq(snagItems.source, "buyer")))
    .returning({ id: snagItems.id });
  await tx
    .update(possessions)
    .set({ notes: null, updatedAt: new Date() })
    .where(inArray(possessions.bookingId, bookingIds));
  return cleared.length;
}
