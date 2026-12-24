import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import {
  adSpends,
  attachments,
  bookings,
  channelPartnerPayouts,
  expenses,
  incentives,
  invoicePayments,
  invoices,
  projects,
  referralRewards,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, canSeeExpenses, ForbiddenError, type PolicySubject } from "@/server/policy";
import { PAYMENT_MODES } from "@/server/db/schema/bookings";
import { sniffType } from "@/lib/file-sniff";
import {
  AUTO_COSTS,
  EXPENSE_CATEGORIES,
  fyBounds,
  fyMonths,
  INCOME_LINES,
  isFy,
  margin,
  prevFy,
  sameDayNextMonth,
  type AutoCost,
  type ExpenseCategory,
  type IncomeLine,
} from "@/lib/finance";
import { financialYear, istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { discardAttachment, filesFor, storeAttachment } from "./files";
import { money, optText, requiredMoney } from "./inventory";

type Subject = PolicySubject & { tenantId: string };

/**
 * Firm expenses and profit (M47). Expenses are recorded by hand (`expense.manage`); the profit
 * view (`finance.read`) puts brokerage invoiced against those expenses and the costs the CRM
 * already holds: ad spend, channel-partner payouts, approved incentives and referral rewards.
 * Profit is on an accrual basis: income is the taxable value of issued invoices by invoice date
 * (GST is not income), an expense counts by the day it was paid less the GST in it.
 */

const rupees = (p: bigint) => Number(p / 100n);
const big = (v: string | null | undefined) => BigInt(v ?? "0");
const monthOf = (day: string) => day.slice(0, 7);
const BILL_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const MAX_BILLS = 3;

function assertManage(ctx: Subject) {
  if (!can(ctx, "expense.manage")) throw new ForbiddenError("expense.manage");
}

async function expenseRow(tx: Tx, id: string) {
  const [e] = await tx.select().from(expenses).where(eq(expenses.id, id)).limit(1);
  if (!e) throw new NotFoundError();
  return e;
}

// ---- Recording ------------------------------------------------------------------------------------

export const expenseInput = z.object({
  spentOn: z.iso.date({ error: "Pick the day it was paid." }),
  category: z.enum(EXPENSE_CATEGORIES, { error: "Pick a category." }),
  amount: requiredMoney,
  gst: money.optional(),
  paidTo: optText(120),
  note: optText(500),
  mode: z.enum(PAYMENT_MODES).default("neft"),
  reference: optText(40),
  projectId: z
    .union([z.uuid(), z.literal("")])
    .transform((v) => v || null)
    .nullable()
    .default(null),
  recurring: z.boolean().default(false),
});
export type ExpenseInput = z.output<typeof expenseInput>;

const auditView = (e: {
  spentOn: string;
  category: string;
  amountPaise: bigint;
  gstPaise: bigint;
  projectId: string | null;
  recurring: boolean;
  paidTo: string | null;
  note: string | null;
}) => ({
  spentOn: e.spentOn,
  category: e.category,
  amountRupees: rupees(e.amountPaise),
  gstRupees: rupees(e.gstPaise),
  projectId: e.projectId,
  recurring: e.recurring,
  // Names and notes can be about people (a salary, a landlord): only their length is kept.
  paidToChars: e.paidTo?.length ?? 0,
  noteChars: e.note?.length ?? 0,
});

/** Record a new expense (id null) or change one. */
export async function saveExpense(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  id: string | null,
  input: ExpenseInput,
  now: Date,
) {
  assertManage(ctx);
  if (input.spentOn > istDateKey(now))
    throw new ValidationError("Pick a day up to today.", { spentOn: ["Pick a day up to today."] });
  const gst = input.gst ?? 0n;
  if (gst > input.amount)
    throw new ValidationError("The GST can't be more than the amount.", {
      gst: ["The GST can't be more than the amount."],
    });
  if (input.projectId) {
    const [p] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, input.projectId));
    if (!p)
      throw new ValidationError("Pick a project from the list.", {
        projectId: ["Pick a project."],
      });
  }
  const values = {
    spentOn: input.spentOn,
    category: input.category,
    amountPaise: input.amount,
    gstPaise: gst,
    paidTo: input.paidTo ?? null,
    note: input.note ?? null,
    mode: input.mode,
    reference: input.reference ?? null,
    projectId: input.projectId,
    recurring: input.recurring,
  };
  if (id) {
    const before = await expenseRow(tx, id);
    await tx.update(expenses).set(values).where(eq(expenses.id, id));
    await record(tx, actor, {
      action: "expense.update",
      entityType: "expense",
      entityId: id,
      before: auditView(before),
      after: auditView(values),
    });
    return { id };
  }
  const newId = uuidv7();
  await tx.insert(expenses).values({
    id: newId,
    tenantId: ctx.tenantId,
    createdBy: ctx.userId,
    ...values,
  });
  await record(tx, actor, {
    action: "expense.create",
    entityType: "expense",
    entityId: newId,
    after: auditView(values),
  });
  return { id: newId };
}

/** Delete an expense and its bills. */
export async function deleteExpense(tx: Tx, ctx: Subject, actor: AuditActor, id: string) {
  assertManage(ctx);
  const e = await expenseRow(tx, id);
  for (const f of await filesFor(tx, ctx.tenantId, "expense", [e.id]))
    await discardAttachment(tx, ctx.tenantId, f.id);
  await tx.delete(expenses).where(eq(expenses.id, e.id));
  await record(tx, actor, {
    action: "expense.delete",
    entityType: "expense",
    entityId: e.id,
    before: auditView(e),
  });
  return { id: e.id };
}

/** The month before "2027-01": "2026-12". */
function prevMonth(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

/** Last month's regular costs that have not been carried into this month yet. */
async function regularToCopy(tx: Tx, month: string) {
  const from = prevMonth(month);
  return tx
    .select()
    .from(expenses)
    .where(
      and(
        eq(expenses.recurring, true),
        gte(expenses.spentOn, `${from}-01`),
        lte(expenses.spentOn, monthEnd(from)),
        sql`not exists (select 1 from expenses c where c.copied_from_id = ${expenses.id})`,
      ),
    )
    .orderBy(asc(expenses.spentOn));
}

export const copyInput = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

/**
 * Carry last month's regular costs (rent, salaries, internet …) into this month, on the same day.
 * Each row is copied once; amounts can then be changed one by one.
 */
export async function copyRegular(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  month: string,
  now: Date,
) {
  assertManage(ctx);
  if (month > monthOf(istDateKey(now)))
    throw new ValidationError("Regular costs can be added up to this month.");
  const rows = await regularToCopy(tx, month);
  const today = istDateKey(now);
  if (!rows.length) throw new ValidationError("There are no regular costs left to add.");
  for (const r of rows) {
    const id = uuidv7();
    await tx.insert(expenses).values({
      id,
      tenantId: ctx.tenantId,
      // Same day as last month, but never after today (a copy is a cost already paid).
      spentOn: [sameDayNextMonth(r.spentOn), today].sort()[0]!,
      category: r.category,
      amountPaise: r.amountPaise,
      gstPaise: r.gstPaise,
      paidTo: r.paidTo,
      note: r.note,
      mode: r.mode,
      reference: null,
      projectId: r.projectId,
      recurring: true,
      copiedFromId: r.id,
      createdBy: ctx.userId,
    });
  }
  await record(tx, actor, {
    action: "expense.copy",
    entityType: "expense",
    entityId: null,
    after: {
      month,
      count: rows.length,
      totalRupees: rupees(rows.reduce((s, r) => s + r.amountPaise, 0n)),
    },
  });
  return { count: rows.length };
}

// ---- Bills ----------------------------------------------------------------------------------------

export async function addBill(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: { expenseId: string; file: File },
) {
  assertManage(ctx);
  const e = await expenseRow(tx, input.expenseId);
  if ((await filesFor(tx, ctx.tenantId, "expense", [e.id])).length >= MAX_BILLS)
    throw new ValidationError(`Up to ${MAX_BILLS} bills per expense.`);
  const head = new Uint8Array(await input.file.slice(0, 64).arrayBuffer());
  const t = sniffType(head);
  if (!t || !BILL_TYPES.includes(t))
    throw new ValidationError("Use a PDF, JPG, PNG or WEBP file.", {
      file: ["Use a PDF, JPG, PNG or WEBP file."],
    });
  const f = await storeAttachment(tx, ctx, {
    file: input.file,
    kind: "document",
    entityType: "expense",
    entityId: e.id,
  });
  await record(tx, actor, {
    action: "expense.bill.add",
    entityType: "expense",
    entityId: e.id,
    after: { attachmentId: f.id, contentType: f.contentType, sizeBytes: f.sizeBytes },
  });
  return { id: f.id };
}

export async function removeBill(tx: Tx, ctx: Subject, actor: AuditActor, attachmentId: string) {
  assertManage(ctx);
  const a = await billAttachment(tx, attachmentId);
  if (!a) throw new NotFoundError();
  await discardAttachment(tx, ctx.tenantId, a.id);
  await record(tx, actor, {
    action: "expense.bill.remove",
    entityType: "expense",
    entityId: a.entityId,
    after: { attachmentId: a.id },
  });
  return { id: a.id };
}

/** A live bill of an expense (for the file route). */
export async function billAttachment(tx: Tx, attachmentId: string) {
  const [a] = await tx
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.id, attachmentId),
        eq(attachments.entityType, "expense"),
        isNull(attachments.deletedAt),
      ),
    )
    .limit(1);
  return a ?? null;
}

// ---- The expenses list ----------------------------------------------------------------------------

export type ExpenseRow = {
  id: string;
  spentOn: string;
  category: ExpenseCategory;
  amountPaise: bigint;
  gstPaise: bigint;
  paidTo: string | null;
  note: string | null;
  mode: (typeof PAYMENT_MODES)[number];
  reference: string | null;
  projectId: string | null;
  projectName: string | null;
  recurring: boolean;
  byName: string | null;
  bills: { id: string; name: string; contentType: string }[];
};

/** Expenses between two days, newest first, with their bills. */
export async function expenseRows(tx: Tx, ctx: Subject, from: string, to: string) {
  const rows = await tx
    .select({
      id: expenses.id,
      spentOn: expenses.spentOn,
      category: expenses.category,
      amountPaise: expenses.amountPaise,
      gstPaise: expenses.gstPaise,
      paidTo: expenses.paidTo,
      note: expenses.note,
      mode: expenses.mode,
      reference: expenses.reference,
      projectId: expenses.projectId,
      projectName: projects.name,
      recurring: expenses.recurring,
      byName: users.name,
    })
    .from(expenses)
    .leftJoin(projects, eq(projects.id, expenses.projectId))
    .leftJoin(users, eq(users.id, expenses.createdBy))
    .where(and(gte(expenses.spentOn, from), lte(expenses.spentOn, to)))
    .orderBy(desc(expenses.spentOn), desc(expenses.createdAt))
    .limit(2000);
  const files = await filesFor(
    tx,
    ctx.tenantId,
    "expense",
    rows.map((r) => r.id),
  );
  return rows.map((r): ExpenseRow => ({
    ...r,
    bills: files
      .filter((f) => f.entityId === r.id)
      .map((f) => ({ id: f.id, name: f.name, contentType: f.contentType })),
  }));
}

/** One month's expenses, by category, and what is waiting to be carried over. */
export async function expenseList(tx: Tx, ctx: Subject, month: string, now: Date) {
  if (!canSeeExpenses(ctx)) throw new ForbiddenError("expense.manage");
  const rows = await expenseRows(tx, ctx, `${month}-01`, monthEnd(month));
  const byCategory = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, 0n])) as Record<
    ExpenseCategory,
    bigint
  >;
  for (const r of rows) byCategory[r.category] += r.amountPaise;
  const thisMonth = monthOf(istDateKey(now));
  const projectList = await tx
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .orderBy(asc(projects.name))
    .limit(300);
  return {
    month,
    thisMonth,
    rows,
    totalPaise: rows.reduce((s, r) => s + r.amountPaise, 0n),
    gstPaise: rows.reduce((s, r) => s + r.gstPaise, 0n),
    byCategory,
    regularWaiting: month <= thisMonth ? (await regularToCopy(tx, month)).length : 0,
    projects: projectList,
    can: { manage: can(ctx, "expense.manage"), profit: can(ctx, "finance.read") },
  };
}

// ---- Profit ---------------------------------------------------------------------------------------

type MonthRow = {
  month: string;
  income: bigint;
  costs: bigint;
  profit: bigint;
};

const istMonth = (col: unknown) =>
  sql<string>`to_char((${col}) at time zone 'Asia/Kolkata', 'YYYY-MM')`;

/**
 * The profit view for one financial year: income by month and by line of business, costs by
 * month, category and source, profit and margin, GST collected against GST paid on expenses,
 * money received, profit by project, and last year's totals for comparison.
 */
export async function profitView(tx: Tx, ctx: Subject, fyIn: string | null, now: Date) {
  if (!can(ctx, "finance.read")) throw new ForbiddenError("finance.read");
  const today = istDateKey(now);
  const fy = fyIn && isFy(fyIn) ? fyIn : financialYear(today);
  const cur = await yearFigures(tx, fy);
  const last = await yearFigures(tx, prevFy(fy));
  // Only compare the same stretch of last year while the year is running.
  const upTo = fy === financialYear(today) ? monthOf(today) : null;
  const sameIdx = upTo ? fyMonths(fy).indexOf(upTo) : 11;
  const lastSlice = last.months.slice(0, sameIdx + 1);
  const sum = (ms: MonthRow[], k: "income" | "costs" | "profit") =>
    ms.reduce((s, m) => s + m[k], 0n);
  const income = sum(cur.months, "income");
  const costs = sum(cur.months, "costs");
  const profit = income - costs;
  const firstYear = financialYear(today);
  return {
    fy,
    years: [firstYear, prevFy(firstYear), prevFy(prevFy(firstYear))],
    upTo,
    months: cur.months,
    incomePaise: income,
    costsPaise: costs,
    profitPaise: profit,
    margin: margin(income, profit),
    incomeByLine: cur.incomeByLine,
    expensesByCategory: cur.expensesByCategory,
    autoCosts: cur.autoCosts,
    gst: cur.gst,
    receivedPaise: cur.receivedPaise,
    projects: cur.projects,
    lastYear: {
      fy: prevFy(fy),
      incomePaise: sum(lastSlice, "income"),
      costsPaise: sum(lastSlice, "costs"),
      profitPaise: sum(lastSlice, "profit"),
    },
    can: {
      manage: can(ctx, "expense.manage"),
      export: can(ctx, "export.run"),
    },
  };
}

async function yearFigures(tx: Tx, fy: string) {
  const [from, to] = fyBounds(fy);
  const months = fyMonths(fy);
  const zero = () => Object.fromEntries(months.map((m) => [m, 0n])) as Record<string, bigint>;
  const incomeM = zero();
  const costM = zero();

  // Income: taxable value of issued invoices, by invoice date and line of business.
  const inv = await tx
    .select({
      month: sql<string>`to_char(${invoices.invoiceDate}, 'YYYY-MM')`,
      line: sql<IncomeLine>`case when ${invoices.bookingId} is not null or ${invoices.developerId} is not null then 'projects' when ${invoices.leaseId} is not null then 'rentals' when ${invoices.resaleDealId} is not null then 'resale' else 'other' end`,
      projectId: bookings.projectId,
      taxable: sql<string>`sum(${invoices.taxablePaise})::text`,
      gst: sql<string>`sum(${invoices.cgstPaise} + ${invoices.sgstPaise} + ${invoices.igstPaise})::text`,
    })
    .from(invoices)
    .leftJoin(bookings, eq(bookings.id, invoices.bookingId))
    .where(
      and(
        notInArray(invoices.status, ["draft", "cancelled"]),
        gte(invoices.invoiceDate, from),
        lte(invoices.invoiceDate, to),
      ),
    )
    .groupBy(sql`1`, sql`2`, bookings.projectId);
  const incomeByLine = Object.fromEntries(INCOME_LINES.map((l) => [l, 0n])) as Record<
    IncomeLine,
    bigint
  >;
  const proj = new Map<string, { income: bigint; costs: bigint }>();
  const projAdd = (id: string | null, k: "income" | "costs", v: bigint) => {
    if (!id) return;
    const p = proj.get(id) ?? { income: 0n, costs: 0n };
    p[k] += v;
    proj.set(id, p);
  };
  let gstCollected = 0n;
  for (const r of inv) {
    const v = big(r.taxable);
    if (r.month in incomeM) incomeM[r.month]! += v;
    incomeByLine[r.line] += v;
    gstCollected += big(r.gst);
    projAdd(r.projectId, "income", v);
  }

  // Expenses, less the GST in them.
  const ex = await tx
    .select({
      month: sql<string>`to_char(${expenses.spentOn}, 'YYYY-MM')`,
      category: expenses.category,
      projectId: expenses.projectId,
      net: sql<string>`sum(${expenses.amountPaise} - ${expenses.gstPaise})::text`,
      gst: sql<string>`sum(${expenses.gstPaise})::text`,
    })
    .from(expenses)
    .where(and(gte(expenses.spentOn, from), lte(expenses.spentOn, to)))
    .groupBy(sql`1`, expenses.category, expenses.projectId);
  const expensesByCategory = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, 0n])) as Record<
    ExpenseCategory,
    bigint
  >;
  let gstPaid = 0n;
  for (const r of ex) {
    const v = big(r.net);
    if (r.month in costM) costM[r.month]! += v;
    expensesByCategory[r.category] += v;
    gstPaid += big(r.gst);
    projAdd(r.projectId, "costs", v);
  }

  // Costs the CRM already holds.
  const autoCosts = Object.fromEntries(AUTO_COSTS.map((c) => [c, 0n])) as Record<AutoCost, bigint>;
  const addAuto = (k: AutoCost, month: string, v: bigint, projectId: string | null = null) => {
    if (!(month in costM)) return;
    costM[month]! += v;
    autoCosts[k] += v;
    projAdd(projectId, "costs", v);
  };
  const ads = await tx
    .select({
      month: sql<string>`to_char(${adSpends.month}, 'YYYY-MM')`,
      v: sql<string>`sum(${adSpends.amountPaise})::text`,
    })
    .from(adSpends)
    .where(and(gte(adSpends.month, from), lte(adSpends.month, to)))
    .groupBy(sql`1`);
  for (const r of ads) addAuto("adSpend", r.month, big(r.v));

  const payoutDay = sql`coalesce(${channelPartnerPayouts.paidOn}::timestamp at time zone 'Asia/Kolkata', ${channelPartnerPayouts.createdAt})`;
  const pay = await tx
    .select({
      month: istMonth(payoutDay),
      projectId: bookings.projectId,
      v: sql<string>`sum(${channelPartnerPayouts.amountPaise})::text`,
    })
    .from(channelPartnerPayouts)
    .leftJoin(bookings, eq(bookings.id, channelPartnerPayouts.bookingId))
    .where(ne(channelPartnerPayouts.status, "cancelled"))
    .groupBy(sql`1`, bookings.projectId);
  for (const r of pay) addAuto("partnerPayouts", r.month, big(r.v), r.projectId);

  const inc = await tx
    .select({
      month: sql<string>`to_char(${incentives.month}, 'YYYY-MM')`,
      projectId: bookings.projectId,
      v: sql<string>`sum(${incentives.amountPaise})::text`,
    })
    .from(incentives)
    .leftJoin(bookings, eq(bookings.id, incentives.bookingId))
    .where(
      and(
        inArray(incentives.status, ["approved", "paid"]),
        gte(incentives.month, from),
        lte(incentives.month, to),
      ),
    )
    .groupBy(sql`1`, bookings.projectId);
  for (const r of inc) addAuto("incentives", r.month, big(r.v), r.projectId);

  const rew = await tx
    .select({
      month: istMonth(sql`coalesce(${referralRewards.paidAt}, ${referralRewards.createdAt})`),
      projectId: bookings.projectId,
      v: sql<string>`sum(${referralRewards.amountPaise})::text`,
    })
    .from(referralRewards)
    .leftJoin(bookings, eq(bookings.id, referralRewards.bookingId))
    .where(ne(referralRewards.status, "cancelled"))
    .groupBy(sql`1`, bookings.projectId);
  for (const r of rew) addAuto("referralRewards", r.month, big(r.v), r.projectId);

  // Money that came in (with GST and TDS), for the cash picture.
  const [rec] = await tx
    .select({
      v: sql<string>`coalesce(sum(${invoicePayments.amountPaise} + ${invoicePayments.tdsPaise}), 0)::text`,
    })
    .from(invoicePayments)
    .where(and(gte(invoicePayments.receivedOn, from), lte(invoicePayments.receivedOn, to)));

  const names = proj.size
    ? await tx
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(inArray(projects.id, [...proj.keys()]))
    : [];
  const projectRows = names
    .map((n) => {
      const p = proj.get(n.id)!;
      return {
        id: n.id,
        name: n.name,
        incomePaise: p.income,
        costsPaise: p.costs,
        profitPaise: p.income - p.costs,
      };
    })
    .sort((a, b) => (b.incomePaise > a.incomePaise ? 1 : b.incomePaise < a.incomePaise ? -1 : 0));

  return {
    months: months.map((m): MonthRow => ({
      month: m,
      income: incomeM[m]!,
      costs: costM[m]!,
      profit: incomeM[m]! - costM[m]!,
    })),
    incomeByLine,
    expensesByCategory,
    autoCosts,
    gst: { collectedPaise: gstCollected, paidPaise: gstPaid },
    receivedPaise: big(rec?.v),
    projects: projectRows,
  };
}

// ---- Privacy --------------------------------------------------------------------------------------

/** Retention: books of account are kept eight years (Companies Act s.128, IT Act s.44AA). */
export const EXPENSE_KEEP_YEARS = 8;

export async function pruneExpenses(tx: Tx, today: string) {
  const [y, m, d] = today.split("-");
  const cutoff = `${Number(y) - EXPENSE_KEEP_YEARS}-${m}-${d}`;
  const old = await tx
    .select({ id: expenses.id })
    .from(expenses)
    .where(sql`${expenses.spentOn} < ${cutoff}`);
  if (!old.length) return 0;
  const ids = old.map((o) => o.id);
  const files = await tx
    .select({ id: attachments.id, tenantId: attachments.tenantId })
    .from(attachments)
    .where(
      and(
        eq(attachments.entityType, "expense"),
        inArray(attachments.entityId, ids),
        isNull(attachments.deletedAt),
      ),
    );
  for (const f of files) await discardAttachment(tx, f.tenantId, f.id);
  // Copies point at their source with ON DELETE SET NULL.
  await tx.delete(expenses).where(inArray(expenses.id, ids));
  return ids.length;
}
