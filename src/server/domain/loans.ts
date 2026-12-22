import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  bookings,
  contacts,
  leads,
  loanCases,
  projects,
  towers,
  units,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import { getVisibleBooking, visibleBooking } from "./bookings";
import { notify } from "./notifications";
import { istDateKey, parseINR } from "@/lib/format";
import {
  addDays,
  bookingLoanStatus,
  defaultChecklist,
  DESK_VIEWS,
  emiPaise,
  isLoanOpen,
  LOAN_CASE_STATUSES,
  LOAN_OPEN,
  loanChecklist,
  loanFeePaise,
  SANCTION_WARN_DAYS,
  type LoanCaseStatus,
  type LoanChecklistItem,
} from "@/lib/loans";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";

type Subject = PolicySubject & { tenantId: string };

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .pipe(noAadhaar)
    .transform((v) => v || null)
    .nullable()
    .optional();
const optDate = z
  .union([z.iso.date(), z.literal("")])
  .transform((v) => v || null)
  .nullable()
  .optional();
const optAmount = z
  .string()
  .trim()
  .max(30)
  .transform((v, c) => {
    if (!v) return null;
    const p = parseINR(v);
    if (p === null) {
      c.addIssue({ code: "custom", message: "Enter an amount like 45 L." });
      return z.NEVER;
    }
    return p;
  })
  .nullable()
  .optional();
/** "8.5" or "8.5 %" to basis points, within a sane range. */
const percent = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(10)
    .transform((v, c) => {
      const t = v.replace(/%/g, "").trim();
      if (!t) return null;
      const n = Number(t);
      if (!Number.isFinite(n) || n < 0 || n > max) {
        c.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return Math.round(n * 100);
    })
    .nullable()
    .optional();

const str = (v: bigint | null | undefined) => (v === null || v === undefined ? null : v.toString());

// ---- Saving a loan file ----------------------------------------------------------------------------

export const loanInput = z.object({
  bookingId: z.uuid(),
  status: z.enum(LOAN_CASE_STATUSES),
  bank: z.string().trim().min(2, "Enter the bank or lender.").max(80).pipe(noAadhaar),
  branch: optText(80),
  bankerName: optText(80),
  applied: optAmount,
  sanctioned: optAmount,
  disbursed: optAmount,
  ratePercent: percent(30, "Enter a rate like 8.5."),
  tenureYears: z
    .union([z.literal(""), z.coerce.number().int().min(1).max(40)])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  appliedOn: optDate,
  sanctionedOn: optDate,
  sanctionValidTill: optDate,
  closedReason: optText(300),
  nextOn: optDate,
  nextNote: optText(300),
  feePercent: percent(5, "Enter a referral fee of 5 % or less, like 0.35."),
});

async function caseFor(tx: Tx, bookingId: string) {
  const [c] = await tx.select().from(loanCases).where(eq(loanCases.bookingId, bookingId)).limit(1);
  return c ?? null;
}

const audited = (c: Partial<typeof loanCases.$inferSelect>) => ({
  status: c.status,
  bank: c.bank,
  appliedPaise: str(c.appliedPaise),
  sanctionedPaise: str(c.sanctionedPaise),
  disbursedPaise: str(c.disbursedPaise),
  rateBps: c.rateBps,
  tenureMonths: c.tenureMonths,
  sanctionValidTill: c.sanctionValidTill,
  nextOn: c.nextOn,
  feeBps: c.feeBps,
});

/** The booking's own loan fields (shown to the buyer and on reports) follow the loan file. */
async function syncBooking(tx: Tx, bookingId: string, c: typeof loanCases.$inferSelect) {
  await tx
    .update(bookings)
    .set({
      loanBank: c.bank,
      loanAmountPaise: c.sanctionedPaise ?? c.appliedPaise,
      loanStatus: bookingLoanStatus(c.status),
    })
    .where(eq(bookings.id, bookingId));
}

/** Start or update the loan file of a booking the subject can see. */
export async function saveLoan(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof loanInput>,
  today = istDateKey(new Date()),
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  const before = await caseFor(tx, b.id);
  if (!before && b.stage === "cancelled") throw new ValidationError("This booking is cancelled.");
  const sanctioned = input.sanctioned ?? null;
  const disbursed = input.disbursed ?? 0n;
  const status: LoanCaseStatus = input.status;
  if (["sanctioned", "disbursing", "disbursed"].includes(status) && sanctioned === null)
    throw new ValidationError("Enter the sanctioned amount.", { sanctioned: ["Required"] });
  if (sanctioned !== null && disbursed > sanctioned)
    throw new ValidationError("Paid out can't be more than the sanctioned amount.", {
      disbursed: ["More than sanctioned"],
    });
  if (disbursed > 0n && !["disbursing", "disbursed"].includes(status) && isLoanOpen(status))
    throw new ValidationError("Set the stage to Paying out or Paid out when money has gone out.", {
      status: ["Check the stage"],
    });
  const values = {
    status,
    bank: input.bank,
    branch: input.branch ?? null,
    bankerName: input.bankerName ?? null,
    appliedPaise: input.applied ?? null,
    sanctionedPaise: sanctioned,
    disbursedPaise: disbursed,
    rateBps: input.ratePercent === 0 ? null : (input.ratePercent ?? null),
    tenureMonths: input.tenureYears ? input.tenureYears * 12 : null,
    appliedOn: input.appliedOn ?? (status !== "docs_pending" ? (before?.appliedOn ?? today) : null),
    sanctionedOn:
      input.sanctionedOn ?? (sanctioned !== null ? (before?.sanctionedOn ?? today) : null),
    sanctionValidTill: input.sanctionValidTill ?? null,
    closedReason: isLoanOpen(status) ? null : (input.closedReason ?? null),
    nextOn: isLoanOpen(status) ? (input.nextOn ?? null) : null,
    nextNote: isLoanOpen(status) ? (input.nextNote ?? null) : null,
    feeBps: input.feePercent ?? 0,
  };
  let row: typeof loanCases.$inferSelect;
  if (before) {
    const remind = before.nextOn !== values.nextOn ? { remindedOn: null } : {};
    const warn =
      before.sanctionValidTill !== values.sanctionValidTill ? { sanctionWarnedOn: null } : {};
    [row] = (await tx
      .update(loanCases)
      .set({ ...values, ...remind, ...warn })
      .where(eq(loanCases.id, before.id))
      .returning()) as [typeof loanCases.$inferSelect];
  } else {
    [row] = (await tx
      .insert(loanCases)
      .values({
        id: uuidv7(),
        tenantId: ctx.tenantId,
        bookingId: b.id,
        checklist: defaultChecklist(),
        createdBy: ctx.userId,
        ...values,
      })
      .returning()) as [typeof loanCases.$inferSelect];
  }
  await syncBooking(tx, b.id, row);
  await record(tx, actor, {
    action: before ? "loan.update" : "loan.create",
    entityType: "booking",
    entityId: b.id,
    before: before ? audited(before) : undefined,
    after: audited(row),
  });
  return { id: row.id };
}

export const loanDeleteInput = z.object({ bookingId: z.uuid() });

/** Remove a loan file started by mistake. The booking keeps its last loan fields. */
export async function deleteLoan(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof loanDeleteInput>,
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  const c = await caseFor(tx, b.id);
  if (!c) throw new NotFoundError();
  await tx.delete(loanCases).where(eq(loanCases.id, c.id));
  await record(tx, actor, {
    action: "loan.delete",
    entityType: "booking",
    entityId: b.id,
    before: audited(c),
  });
  return { ok: true };
}

// ---- Document checklist ----------------------------------------------------------------------------

export const checklistInput = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("tick"),
    bookingId: z.uuid(),
    key: z.string().max(30),
    done: z.boolean(),
  }),
  z.object({
    op: z.literal("add"),
    bookingId: z.uuid(),
    label: z.string().trim().min(2, "Name the document.").max(60).pipe(noAadhaar),
  }),
  z.object({ op: z.literal("remove"), bookingId: z.uuid(), key: z.string().max(30) }),
]);

/** Tick a document as received (or not), add a document the bank asked for, or remove one. */
export async function updateChecklist(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof checklistInput>,
  today = istDateKey(new Date()),
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  const c = await caseFor(tx, b.id);
  if (!c) throw new NotFoundError();
  let list: LoanChecklistItem[] = loanChecklist.parse(c.checklist);
  let detail: string;
  if (input.op === "tick") {
    const item = list.find((x) => x.key === input.key);
    if (!item) throw new NotFoundError();
    list = list.map((x) =>
      x.key === input.key ? { ...x, done: input.done, doneOn: input.done ? today : null } : x,
    );
    detail = input.key;
  } else if (input.op === "add") {
    if (list.length >= 30) throw new ValidationError("This file already lists 30 documents.");
    const key = `c_${uuidv7().replace(/-/g, "").slice(-10)}`;
    list = [...list, { key, label: input.label, done: false, doneOn: null }];
    detail = key;
  } else {
    if (!list.some((x) => x.key === input.key)) throw new NotFoundError();
    list = list.filter((x) => x.key !== input.key);
    detail = input.key;
  }
  await tx.update(loanCases).set({ checklist: list }).where(eq(loanCases.id, c.id));
  await record(tx, actor, {
    action: "loan.checklist",
    entityType: "booking",
    entityId: b.id,
    after: {
      op: input.op,
      key: detail,
      done: list.filter((x) => x.done).length,
      total: list.length,
    },
  });
  return { ok: true };
}

// ---- Referral fee ----------------------------------------------------------------------------------

export const feeInput = z.object({
  bookingId: z.uuid(),
  receivedOn: optDate,
  amount: optAmount,
});

/** Accounts record the referral fee the bank paid the firm (or clear it). */
export async function setLoanFee(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof feeInput>,
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  const c = await caseFor(tx, b.id);
  if (!c) throw new NotFoundError();
  const amount = input.amount ?? null;
  const on = input.receivedOn ?? null;
  if ((amount === null) !== (on === null))
    throw new ValidationError("Enter both the date and the amount received, or neither.");
  await tx
    .update(loanCases)
    .set({ feeReceivedOn: on, feeReceivedPaise: amount })
    .where(eq(loanCases.id, c.id));
  await record(tx, actor, {
    action: "loan.fee",
    entityType: "booking",
    entityId: b.id,
    before: { feeReceivedOn: c.feeReceivedOn, feeReceivedPaise: str(c.feeReceivedPaise) },
    after: { feeReceivedOn: on, feeReceivedPaise: str(amount) },
  });
  return { ok: true };
}

// ---- Reading ---------------------------------------------------------------------------------------

function viewOf(c: typeof loanCases.$inferSelect, today: string) {
  const list = loanChecklist.catch([]).parse(c.checklist);
  const open = isLoanOpen(c.status);
  const principal = c.sanctionedPaise ?? c.appliedPaise ?? 0n;
  const feeBase = c.disbursedPaise > 0n ? c.disbursedPaise : (c.sanctionedPaise ?? 0n);
  const warnFrom = addDays(today, SANCTION_WARN_DAYS);
  return {
    id: c.id,
    bookingId: c.bookingId,
    status: c.status,
    bank: c.bank,
    branch: c.branch,
    bankerName: c.bankerName,
    appliedPaise: c.appliedPaise,
    sanctionedPaise: c.sanctionedPaise,
    disbursedPaise: c.disbursedPaise,
    rateBps: c.rateBps,
    tenureMonths: c.tenureMonths,
    appliedOn: c.appliedOn,
    sanctionedOn: c.sanctionedOn,
    sanctionValidTill: c.sanctionValidTill,
    closedReason: c.closedReason,
    nextOn: c.nextOn,
    nextNote: c.nextNote,
    feeBps: c.feeBps,
    feeExpectedPaise: loanFeePaise(feeBase, c.feeBps),
    feeReceivedOn: c.feeReceivedOn,
    feeReceivedPaise: c.feeReceivedPaise,
    checklist: list,
    docsDone: list.filter((x) => x.done).length,
    docsTotal: list.length,
    emiPaise: c.rateBps && c.tenureMonths ? emiPaise(principal, c.rateBps, c.tenureMonths) : null,
    followupDue: open && !!c.nextOn && c.nextOn <= today,
    sanctionEnding:
      open &&
      c.status !== "disbursed" &&
      !!c.sanctionValidTill &&
      c.disbursedPaise < (c.sanctionedPaise ?? 0n) &&
      c.sanctionValidTill <= warnFrom,
    sanctionExpired: open && !!c.sanctionValidTill && c.sanctionValidTill < today,
    updatedAt: c.updatedAt,
  };
}
export type LoanView = ReturnType<typeof viewOf>;

/** The loan file on one booking (the booking must be visible), or null. */
export async function loanForBooking(tx: Tx, ctx: PolicySubject, bookingId: string) {
  await getVisibleBooking(tx, ctx, bookingId);
  const c = await caseFor(tx, bookingId);
  return c ? viewOf(c, istDateKey(new Date())) : null;
}

export const deskInput = z.object({
  show: z.enum(DESK_VIEWS).default("open"),
});

/** The loan desk: every loan file on bookings the subject can see, with the headline numbers. */
export async function loanDesk(
  tx: Tx,
  ctx: PolicySubject,
  input: z.output<typeof deskInput>,
  today = istDateKey(new Date()),
) {
  const rows = await tx
    .select({
      c: loanCases,
      buyerName: contacts.name,
      projectName: projects.name,
      towerName: towers.name,
      unitNumber: units.unitNumber,
      ownerName: users.name,
    })
    .from(loanCases)
    .innerJoin(bookings, eq(bookings.id, loanCases.bookingId))
    .innerJoin(leads, eq(leads.id, bookings.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(projects, eq(projects.id, bookings.projectId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .leftJoin(users, eq(users.id, bookings.ownerId))
    .where(visibleBooking(ctx))
    .orderBy(asc(loanCases.nextOn), asc(loanCases.createdAt))
    .limit(1000);
  const all = rows.map((r) => ({
    ...viewOf(r.c, today),
    buyerName: r.buyerName,
    unit: [r.projectName, r.towerName, r.unitNumber].filter(Boolean).join(" · "),
    ownerName: r.ownerName,
  }));
  const open = all.filter((x) => isLoanOpen(x.status));
  const fyFrom = `${Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0)}-04-01`;
  const kpis = {
    open: open.length,
    due: open.filter((x) => x.followupDue).length,
    awaiting: open.reduce((s, x) => s + ((x.sanctionedPaise ?? 0n) - x.disbursedPaise), 0n),
    disbursedFy: all
      .filter((x) => x.disbursedPaise > 0n && (x.sanctionedOn ?? "") >= fyFrom)
      .reduce((s, x) => s + x.disbursedPaise, 0n),
    feesDue: all
      .filter((x) => x.feeBps > 0 && x.disbursedPaise > 0n && !x.feeReceivedOn)
      .reduce((s, x) => s + loanFeePaise(x.disbursedPaise, x.feeBps), 0n),
  };
  const shown = all.filter((x) =>
    input.show === "open"
      ? isLoanOpen(x.status)
      : input.show === "due"
        ? x.followupDue || x.sanctionEnding
        : input.show === "done"
          ? x.status === "disbursed"
          : x.status === "rejected" || x.status === "withdrawn",
  );
  return { rows: shown, kpis, canFee: can(ctx, "invoice.manage") };
}

// ---- Reminders -------------------------------------------------------------------------------------

/**
 * Daily: remind the booking's owner (or whoever opened the file) when a loan file's follow-up day
 * comes, and once when its sanction letter runs out within 15 days with money still to pay out.
 * The notification names nobody: it links to the booking.
 */
export async function loanNudges(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const today = istDateKey(now);
    const open = inArray(loanCases.status, [...LOAN_OPEN]);
    const due = await tx
      .select({
        id: loanCases.id,
        bookingId: loanCases.bookingId,
        nextOn: loanCases.nextOn,
        bank: loanCases.bank,
        ownerId: bookings.ownerId,
        createdBy: loanCases.createdBy,
      })
      .from(loanCases)
      .innerJoin(bookings, eq(bookings.id, loanCases.bookingId))
      .where(
        and(
          open,
          ne(bookings.stage, "cancelled"),
          lte(loanCases.nextOn, today),
          or(isNull(loanCases.remindedOn), ne(loanCases.remindedOn, loanCases.nextOn)),
        ),
      )
      .limit(500);
    for (const r of due) {
      await notify(tx, tenantId, [r.ownerId ?? r.createdBy], "loan_followup", null, {
        bookingId: r.bookingId,
        detail: r.bank,
      });
      await tx.update(loanCases).set({ remindedOn: r.nextOn }).where(eq(loanCases.id, r.id));
    }
    const ending = await tx
      .select({
        id: loanCases.id,
        bookingId: loanCases.bookingId,
        bank: loanCases.bank,
        ownerId: bookings.ownerId,
        createdBy: loanCases.createdBy,
      })
      .from(loanCases)
      .innerJoin(bookings, eq(bookings.id, loanCases.bookingId))
      .where(
        and(
          inArray(loanCases.status, ["sanctioned", "disbursing"]),
          ne(bookings.stage, "cancelled"),
          isNotNull(loanCases.sanctionValidTill),
          lte(loanCases.sanctionValidTill, addDays(today, SANCTION_WARN_DAYS)),
          isNull(loanCases.sanctionWarnedOn),
          sql`${loanCases.disbursedPaise} < coalesce(${loanCases.sanctionedPaise}, 0)`,
        ),
      )
      .limit(500);
    for (const r of ending) {
      await notify(tx, tenantId, [r.ownerId ?? r.createdBy], "loan_followup", null, {
        bookingId: r.bookingId,
        detail: r.bank,
      });
      await tx.update(loanCases).set({ sanctionWarnedOn: today }).where(eq(loanCases.id, r.id));
    }
    return { followups: due.length, sanctions: ending.length };
  });
}
