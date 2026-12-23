import "server-only";
import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import { contacts, eois, leads, projects, towers, units, users } from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { eoiScope, type PolicySubject } from "@/server/policy";
import {
  EOI_TOKEN_MAX,
  EOI_TOKEN_MIN,
  FLOOR_BANDS,
  queueLabel,
  type EoiStatus,
  type FloorBand,
} from "@/lib/eoi";
import { istDateKey, parseINR } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import { createBooking } from "./bookings";
import { addActivity, getVisibleLead } from "./leads";

type Subject = PolicySubject & { tenantId: string };

const MODES = ["cheque", "neft", "rtgs", "upi", "cash", "loan", "other"] as const;

const visible = (ctx: Subject) =>
  eoiScope(ctx, { ownerId: leads.ownerId, createdBy: leads.createdBy, deletedAt: leads.deletedAt });

// ---- Input --------------------------------------------------------------------------------------

const money = (opts: { min?: bigint; max?: bigint; message: string }) =>
  z
    .string()
    .trim()
    .max(30)
    .transform((v, c) => {
      const p = parseINR(v);
      if (
        p === null ||
        (opts.min !== undefined && p < opts.min) ||
        (opts.max !== undefined && p > opts.max)
      ) {
        c.addIssue({ code: "custom", message: opts.message, path: [] });
        return z.NEVER;
      }
      return p;
    });
const token = money({
  min: EOI_TOKEN_MIN,
  max: EOI_TOKEN_MAX,
  message: "Enter a token between ₹1,000 and ₹1 Cr, e.g. 1 L.",
});
const optMoney = z
  .string()
  .trim()
  .max(30)
  .transform((v, c) => {
    if (!v) return null;
    const p = parseINR(v);
    if (p === null || p <= 0n) {
      c.addIssue({ code: "custom", message: "Enter an amount like 95 L or 1.2 Cr." });
      return z.NEVER;
    }
    return p;
  });
const optText = (max: number) =>
  freeText(max)
    .transform((v) => v || null)
    .nullable()
    .optional();

const prefsShape = {
  bhk: z.array(z.number().int().min(1).max(10)).max(6),
  towerId: z.uuid().nullable(),
  floorBand: z.enum(FLOOR_BANDS),
  budgetMax: optMoney,
  notes: optText(1000),
};
const paymentShape = {
  token,
  paidOn: z.iso.date(),
  mode: z.enum(MODES),
  reference: optText(40),
};

export const eoiInput = z.object({
  leadId: z.uuid(),
  projectId: z.uuid(),
  ...paymentShape,
  ...prefsShape,
});
export const eoiUpdateInput = z.object({ eoiId: z.uuid(), ...paymentShape, ...prefsShape });
export const eoiRefundInput = z.object({
  eoiId: z.uuid(),
  refundedOn: z.iso.date(),
  /** Blank = the whole token. */
  amount: z
    .string()
    .trim()
    .max(30)
    .transform((v, c) => {
      if (!v) return null;
      const p = parseINR(v);
      if (p === null || p < 0n) {
        c.addIssue({ code: "custom", message: "Enter an amount like 50,000, or leave it blank." });
        return z.NEVER;
      }
      return p;
    }),
  reference: optText(40),
});
export const eoiConvertInput = z.object({
  eoiId: z.uuid(),
  unitId: z.uuid(),
  bookedOn: z.iso.date(),
  agreementValue: money({
    min: 1n,
    message: "Enter the agreement value, e.g. 1.2 Cr.",
  }),
  /** Allot even though earlier queue numbers are still waiting. */
  outOfTurn: z.boolean().default(false),
});
export const eoiSettingsInput = z.object({
  projectId: z.uuid(),
  open: z.boolean(),
  token: z
    .string()
    .trim()
    .max(30)
    .transform((v, c) => {
      if (!v) return null;
      const p = parseINR(v);
      if (p === null || p < EOI_TOKEN_MIN || p > EOI_TOKEN_MAX) {
        c.addIssue({
          code: "custom",
          message: "Enter a token between ₹1,000 and ₹1 Cr, e.g. 1 L.",
        });
        return z.NEVER;
      }
      return p;
    }),
  launchOn: z
    .union([z.iso.date(), z.literal("")])
    .transform((v) => v || null)
    .nullable(),
});

// ---- Reads --------------------------------------------------------------------------------------

export type EoiRow = {
  id: string;
  queueNo: number;
  label: string;
  projectId: string;
  projectName: string;
  leadId: string;
  buyerName: string;
  ownerName: string | null;
  tokenPaise: bigint;
  paidOn: string;
  mode: (typeof MODES)[number];
  reference: string | null;
  bhk: number[];
  towerId: string | null;
  towerName: string | null;
  floorBand: FloorBand;
  budgetMaxPaise: bigint | null;
  notes: string | null;
  status: EoiStatus;
  bookingId: string | null;
  unitNumber: string | null;
  convertedOn: string | null;
  refundedOn: string | null;
  refundPaise: bigint | null;
};

const bookedUnit = sql<
  string | null
>`(select u.unit_number from bookings b join units u on u.id = b.unit_id where b.id = ${eois.bookingId})`;

function rowsQuery(tx: Tx) {
  return tx
    .select({
      id: eois.id,
      queueNo: eois.queueNo,
      projectId: eois.projectId,
      projectName: projects.name,
      leadId: eois.leadId,
      buyerName: contacts.name,
      ownerName: users.name,
      tokenPaise: eois.tokenPaise,
      paidOn: eois.paidOn,
      mode: eois.mode,
      reference: eois.reference,
      bhk: eois.bhk,
      towerId: eois.towerId,
      towerName: towers.name,
      floorBand: eois.floorBand,
      budgetMaxPaise: eois.budgetMaxPaise,
      notes: eois.notes,
      status: eois.status,
      bookingId: eois.bookingId,
      unitNumber: bookedUnit,
      convertedOn: eois.convertedOn,
      refundedOn: eois.refundedOn,
      refundPaise: eois.refundPaise,
    })
    .from(eois)
    .innerJoin(leads, eq(leads.id, eois.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(projects, eq(projects.id, eois.projectId))
    .leftJoin(users, eq(users.id, leads.ownerId))
    .leftJoin(towers, eq(towers.id, eois.towerId))
    .$dynamic();
}

const toRow = (r: Omit<EoiRow, "label">): EoiRow => ({ ...r, label: queueLabel(r.queueNo) });

async function getVisibleEoi(tx: Tx, ctx: Subject, id: string) {
  const [r] = await rowsQuery(tx)
    .where(and(eq(eois.id, id), visible(ctx)))
    .limit(1);
  if (!r) throw new NotFoundError();
  return toRow(r);
}

async function projectOf(tx: Tx, id: string) {
  const [p] = await tx
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      eoiOpen: projects.eoiOpen,
      eoiTokenPaise: projects.eoiTokenPaise,
      launchOn: projects.launchOn,
      bhkOptions: projects.bhkOptions,
      archivedAt: projects.archivedAt,
    })
    .from(projects)
    .where(eq(projects.id, id));
  if (!p) throw new NotFoundError();
  return p;
}

const towersOf = (tx: Tx, projectId: string) =>
  tx
    .select({ id: towers.id, name: towers.name })
    .from(towers)
    .where(eq(towers.projectId, projectId))
    .orderBy(asc(towers.name));

/** M43: the project's EOI tab: the window, the numbers, the queue and the flats free to allot. */
export async function eoiBoard(tx: Tx, ctx: Subject, projectId: string) {
  const p = await projectOf(tx, projectId);
  const rows = (
    await rowsQuery(tx)
      .where(and(eq(eois.projectId, projectId), visible(ctx)))
      .orderBy(asc(eois.queueNo))
      .limit(1000)
  ).map(toRow);
  const free = await tx
    .select({
      id: units.id,
      unitNumber: units.unitNumber,
      towerId: units.towerId,
      floor: units.floor,
      bhk: units.bhk,
      pricePaise: units.pricePaise,
    })
    .from(units)
    .where(and(eq(units.projectId, projectId), eq(units.status, "available")))
    .orderBy(asc(units.unitNumber))
    .limit(2000);
  const [top] = await tx
    .select({ n: sql<number>`coalesce(max(${units.floor}), 0)::int` })
    .from(units)
    .where(eq(units.projectId, projectId));
  const active = rows.filter((r) => r.status === "active");
  return {
    project: {
      id: p.id,
      name: p.name,
      status: p.status,
      eoiOpen: p.eoiOpen,
      eoiTokenPaise: p.eoiTokenPaise,
      launchOn: p.launchOn,
      bhkOptions: p.bhkOptions,
    },
    towers: await towersOf(tx, projectId),
    topFloor: top?.n ?? 0,
    kpis: {
      active: active.length,
      heldPaise: active.reduce((s, r) => s + r.tokenPaise, 0n),
      converted: rows.filter((r) => r.status === "converted").length,
      refunded: rows.filter((r) => r.status === "refunded").length,
    },
    rows,
    units: free,
  };
}

/** M43: a lead's EOIs, and the projects taking EOIs now (for the add dialog). */
export async function leadEois(tx: Tx, ctx: Subject, leadId: string) {
  await getVisibleLead(tx, ctx, leadId);
  const rows = (
    await rowsQuery(tx)
      .where(and(eq(eois.leadId, leadId), visible(ctx)))
      .orderBy(desc(eois.createdAt))
  ).map(toRow);
  const open = await tx
    .select({
      id: projects.id,
      name: projects.name,
      eoiTokenPaise: projects.eoiTokenPaise,
      launchOn: projects.launchOn,
      bhkOptions: projects.bhkOptions,
    })
    .from(projects)
    .where(and(eq(projects.eoiOpen, true), isNull(projects.archivedAt)))
    .orderBy(asc(projects.name));
  const ts = open.length
    ? await tx
        .select({ id: towers.id, name: towers.name, projectId: towers.projectId })
        .from(towers)
        .where(
          inArray(
            towers.projectId,
            open.map((p) => p.id),
          ),
        )
        .orderBy(asc(towers.name))
    : [];
  return {
    rows,
    projects: open.map((p) => ({
      ...p,
      towers: ts.filter((t) => t.projectId === p.id).map(({ id, name }) => ({ id, name })),
    })),
  };
}

/** One EOI for its acknowledgement PDF. */
export async function eoiForReceipt(tx: Tx, ctx: Subject, id: string) {
  const eoi = await getVisibleEoi(tx, ctx, id);
  const p = await projectOf(tx, eoi.projectId);
  return { eoi, launchOn: p.launchOn };
}

// ---- Changes ------------------------------------------------------------------------------------

const auditPrefs = (i: {
  bhk: number[];
  towerId: string | null;
  floorBand: FloorBand;
  budgetMax: bigint | null;
  notes?: string | null | undefined;
}) => ({
  bhk: i.bhk,
  towerId: i.towerId,
  floorBand: i.floorBand,
  budgetMaxPaise: i.budgetMax?.toString() ?? null,
  notesChars: i.notes?.length ?? 0,
});

async function checkTower(tx: Tx, projectId: string, towerId: string | null) {
  if (!towerId) return;
  const [t] = await tx
    .select({ id: towers.id })
    .from(towers)
    .where(and(eq(towers.id, towerId), eq(towers.projectId, projectId)));
  if (!t)
    throw new ValidationError("Pick a tower of this project.", {
      towerId: ["Pick a tower of this project."],
    });
}

function checkPaidOn(paidOn: string, now: Date) {
  if (paidOn > istDateKey(now))
    throw new ValidationError("The token date can't be in the future.", {
      paidOn: ["The token date can't be in the future."],
    });
}

export async function recordEoi(
  tx: Tx,
  ctx: Subject & { userId: string },
  actor: AuditActor,
  input: z.output<typeof eoiInput>,
  now = new Date(),
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  checkPaidOn(input.paidOn, now);
  // Lock the project so two EOIs at the same moment get different numbers.
  const [p] = await tx
    .select({
      id: projects.id,
      name: projects.name,
      eoiOpen: projects.eoiOpen,
      archivedAt: projects.archivedAt,
    })
    .from(projects)
    .where(eq(projects.id, input.projectId))
    .for("update");
  if (!p) throw new NotFoundError();
  if (!p.eoiOpen || p.archivedAt)
    throw new ValidationError("This project isn't taking EOIs right now.", {
      projectId: ["This project isn't taking EOIs right now."],
    });
  await checkTower(tx, p.id, input.towerId);
  const [dup] = await tx
    .select({ id: eois.id })
    .from(eois)
    .where(and(eq(eois.projectId, p.id), eq(eois.leadId, lead.id), eq(eois.status, "active")))
    .limit(1);
  if (dup)
    throw new ValidationError("This buyer already has an active EOI for this project.", {
      projectId: ["This buyer already has an active EOI for this project."],
    });
  const [last] = await tx
    .select({ n: sql<number>`coalesce(max(${eois.queueNo}), 0)::int` })
    .from(eois)
    .where(eq(eois.projectId, p.id));
  const queueNo = (last?.n ?? 0) + 1;
  const id = uuidv7();
  await tx.insert(eois).values({
    id,
    tenantId: ctx.tenantId,
    projectId: p.id,
    leadId: lead.id,
    queueNo,
    tokenPaise: input.token,
    paidOn: input.paidOn,
    mode: input.mode,
    reference: input.reference ?? null,
    bhk: [...new Set(input.bhk)].sort((a, b) => a - b),
    towerId: input.towerId,
    floorBand: input.floorBand,
    budgetMaxPaise: input.budgetMax,
    notes: input.notes ?? null,
    createdBy: ctx.userId,
  });
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "eoi", {
    event: "recorded",
    eoiId: id,
    project: p.name,
    queue: queueLabel(queueNo),
    tokenPaise: input.token.toString(),
  });
  await record(tx, actor, {
    action: "eoi.create",
    entityType: "eoi",
    entityId: id,
    after: {
      projectId: p.id,
      leadId: lead.id,
      queueNo,
      tokenPaise: input.token.toString(),
      paidOn: input.paidOn,
      mode: input.mode,
      ...auditPrefs(input),
    },
  });
  return { id, queueNo, label: queueLabel(queueNo) };
}

async function activeEoi(tx: Tx, ctx: Subject, id: string) {
  const e = await getVisibleEoi(tx, ctx, id);
  if (e.status !== "active")
    throw new ValidationError("This EOI is already closed.", {
      eoiId: ["This EOI is already closed."],
    });
  return e;
}

export async function updateEoi(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof eoiUpdateInput>,
  now = new Date(),
) {
  const e = await activeEoi(tx, ctx, input.eoiId);
  checkPaidOn(input.paidOn, now);
  await checkTower(tx, e.projectId, input.towerId);
  await tx
    .update(eois)
    .set({
      tokenPaise: input.token,
      paidOn: input.paidOn,
      mode: input.mode,
      reference: input.reference ?? null,
      bhk: [...new Set(input.bhk)].sort((a, b) => a - b),
      towerId: input.towerId,
      floorBand: input.floorBand,
      budgetMaxPaise: input.budgetMax,
      notes: input.notes ?? null,
      updatedAt: now,
    })
    .where(eq(eois.id, e.id));
  await record(tx, actor, {
    action: "eoi.update",
    entityType: "eoi",
    entityId: e.id,
    before: {
      tokenPaise: e.tokenPaise.toString(),
      paidOn: e.paidOn,
      mode: e.mode,
      ...auditPrefs({ ...e, budgetMax: e.budgetMaxPaise }),
    },
    after: {
      tokenPaise: input.token.toString(),
      paidOn: input.paidOn,
      mode: input.mode,
      ...auditPrefs(input),
    },
  });
  return { id: e.id };
}

export async function refundEoi(
  tx: Tx,
  ctx: Subject & { userId: string },
  actor: AuditActor,
  input: z.output<typeof eoiRefundInput>,
  now = new Date(),
) {
  const e = await activeEoi(tx, ctx, input.eoiId);
  if (input.refundedOn > istDateKey(now))
    throw new ValidationError("The refund date can't be in the future.", {
      refundedOn: ["The refund date can't be in the future."],
    });
  if (input.refundedOn < e.paidOn)
    throw new ValidationError("The refund can't be before the token was paid.", {
      refundedOn: ["The refund can't be before the token was paid."],
    });
  const amount = input.amount ?? e.tokenPaise;
  if (amount > e.tokenPaise)
    throw new ValidationError("The refund can't be more than the token.", {
      amount: ["The refund can't be more than the token."],
    });
  await tx
    .update(eois)
    .set({
      status: "refunded",
      refundedOn: input.refundedOn,
      refundPaise: amount,
      refundReference: input.reference ?? null,
      updatedAt: now,
    })
    .where(eq(eois.id, e.id));
  await addActivity(tx, ctx.tenantId, e.leadId, ctx.userId, "eoi", {
    event: "refunded",
    eoiId: e.id,
    project: e.projectName,
    queue: e.label,
    refundPaise: amount.toString(),
  });
  await record(tx, actor, {
    action: "eoi.refund",
    entityType: "eoi",
    entityId: e.id,
    before: { status: "active" },
    after: { status: "refunded", refundedOn: input.refundedOn, refundPaise: amount.toString() },
  });
  return { id: e.id };
}

/**
 * Launch day: turn an EOI into a booking for a free flat of the project. The token becomes the
 * booking's received token payment. Earlier queue numbers still waiting block it unless the caller
 * says to allot out of turn (recorded in the audit).
 */
export async function convertEoi(
  tx: Tx,
  ctx: Subject & { userId: string },
  actor: AuditActor,
  input: z.output<typeof eoiConvertInput>,
  now = new Date(),
) {
  const e = await activeEoi(tx, ctx, input.eoiId);
  if (input.bookedOn > istDateKey(now))
    throw new ValidationError("The booking date can't be in the future.", {
      bookedOn: ["The booking date can't be in the future."],
    });
  const [u] = await tx
    .select({ id: units.id, projectId: units.projectId, unitNumber: units.unitNumber })
    .from(units)
    .where(eq(units.id, input.unitId));
  if (!u || u.projectId !== e.projectId)
    throw new ValidationError("Pick a flat in this project.", {
      unitId: ["Pick a flat in this project."],
    });
  // Count every earlier waiting EOI of the firm, not only those this user sees.
  const [ahead] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(eois)
    .where(
      and(eq(eois.projectId, e.projectId), eq(eois.status, "active"), lt(eois.queueNo, e.queueNo)),
    );
  const waiting = ahead?.n ?? 0;
  if (waiting > 0 && !input.outOfTurn)
    throw new ValidationError(
      `${waiting} earlier EOI${waiting === 1 ? " is" : "s are"} still waiting. Tick "Allot out of turn" to go ahead.`,
      { outOfTurn: [`${waiting} earlier EOI${waiting === 1 ? " is" : "s are"} still waiting.`] },
    );
  const booking = await createBooking(tx, ctx, actor, {
    leadId: e.leadId,
    unitId: u.id,
    bookedOn: input.bookedOn,
    agreementValue: input.agreementValue,
    tokenAmount: e.tokenPaise,
    tokenMode: e.mode,
    tokenReference: e.reference,
    notes: `From EOI ${e.label}`,
  });
  await tx
    .update(eois)
    .set({
      status: "converted",
      bookingId: booking.id,
      convertedOn: input.bookedOn,
      updatedAt: now,
    })
    .where(eq(eois.id, e.id));
  await addActivity(tx, ctx.tenantId, e.leadId, ctx.userId, "eoi", {
    event: "converted",
    eoiId: e.id,
    bookingId: booking.id,
    project: e.projectName,
    queue: e.label,
    unit: u.unitNumber,
  });
  await record(tx, actor, {
    action: "eoi.convert",
    entityType: "eoi",
    entityId: e.id,
    before: { status: "active" },
    after: {
      status: "converted",
      bookingId: booking.id,
      unitId: u.id,
      bookedOn: input.bookedOn,
      outOfTurn: waiting > 0,
      skippedAhead: waiting,
    },
  });
  return { id: e.id, bookingId: booking.id };
}

export async function saveEoiSettings(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof eoiSettingsInput>,
  now = new Date(),
) {
  const p = await projectOf(tx, input.projectId);
  if (input.open && p.archivedAt)
    throw new ValidationError("Archived projects can't take EOIs.", {
      open: ["Archived projects can't take EOIs."],
    });
  await tx
    .update(projects)
    .set({
      eoiOpen: input.open,
      eoiTokenPaise: input.token,
      launchOn: input.launchOn,
      updatedAt: now,
    })
    .where(eq(projects.id, p.id));
  await record(tx, actor, {
    action: "project.eoi_settings",
    entityType: "project",
    entityId: p.id,
    before: {
      eoiOpen: p.eoiOpen,
      eoiTokenPaise: p.eoiTokenPaise?.toString() ?? null,
      launchOn: p.launchOn,
    },
    after: {
      eoiOpen: input.open,
      eoiTokenPaise: input.token?.toString() ?? null,
      launchOn: input.launchOn,
    },
  });
  return { id: p.id };
}

// ---- Erasure ------------------------------------------------------------------------------------

/** DPDP erasure: the buyer's EOIs lose their notes (amounts and dates stay for the accounts). */
export async function eraseEoiNotes(tx: Tx, leadIds: string[]) {
  if (!leadIds.length) return 0;
  const r = await tx
    .update(eois)
    .set({ notes: null, updatedAt: new Date() })
    .where(and(inArray(eois.leadId, leadIds), sql`${eois.notes} is not null`))
    .returning({ id: eois.id });
  return r.length;
}
