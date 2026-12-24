"use client";
import {
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  FileText,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { IncomeCostColumns } from "@/components/analytics/charts";
import { FilePicker } from "@/components/crm/file-picker";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  addBillAction,
  copyRegularAction,
  createExpenseAction,
  deleteExpenseAction,
  removeBillAction,
  updateExpenseAction,
} from "@/server/actions/finance";
import type { ExpenseRow } from "@/server/domain/finance";
import type { ExpenseListData } from "@/server/queries/finance";
import { cn } from "@/lib/cn";
import { EXPENSE_CATEGORIES } from "@/lib/finance";
import { formatDate, formatINR, formatINRFull, formatMonth } from "@/lib/format";

const MODES = ["neft", "upi", "rtgs", "cheque", "cash", "other"] as const;

const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const asTyped = (p: bigint) => (p === 0n ? "" : String(Number(p) / 100));

/** M47: one month's expenses, with add, edit, bills and "add regular costs". */
export function ExpensesPanel({ d, today }: { d: ExpenseListData; today: string }) {
  const t = useTranslations("finance.expenses");
  const tc = useTranslations("finance.category");
  const [editing, setEditing] = useState<ExpenseRow | "new" | null>(null);
  const { run, pending, error } = useRun();
  const [notice, setNotice] = useState<string | null>(null);
  const href = (m: string) => `/finance?tab=expenses&month=${m}`;
  const canNext = d.month < d.thisMonth;
  const used = EXPENSE_CATEGORIES.filter((c) => d.byCategory[c] > 0n);
  const maxCat = used.reduce((m, c) => (d.byCategory[c] > m ? d.byCategory[c] : m), 0n);

  return (
    <div className="space-y-5" data-testid="expenses-panel">
      <div className="flex flex-wrap items-center gap-3">
        <div className="glass-inset inline-flex items-center rounded-full p-1">
          <Link
            href={href(shiftMonth(d.month, -1))}
            aria-label={t("prev")}
            className="hover:text-brand-900 focus-visible:ring-brand-600 text-ink-soft inline-flex size-10 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
          >
            <ChevronLeft aria-hidden className="size-4" />
          </Link>
          <h2 className="text-ink min-w-36 px-2 text-center text-[15px] font-semibold tracking-tight">
            {t("title", { month: formatMonth(d.month) })}
          </h2>
          {canNext ? (
            <Link
              href={href(shiftMonth(d.month, 1))}
              aria-label={t("next")}
              className="hover:text-brand-900 focus-visible:ring-brand-600 text-ink-soft inline-flex size-10 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
            >
              <ChevronRight aria-hidden className="size-4" />
            </Link>
          ) : (
            <span className="size-10" aria-hidden />
          )}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {d.can.manage && d.regularWaiting > 0 ? (
            <Button
              variant="outline"
              disabled={pending}
              title={t("regularHint")}
              data-testid="copy-regular"
              onClick={() =>
                run(
                  () => copyRegularAction({ month: d.month }),
                  () => setNotice(t("regularDone", { n: d.regularWaiting })),
                )
              }
            >
              <CopyPlus aria-hidden /> {t("regular", { n: d.regularWaiting })}
            </Button>
          ) : null}
          {d.can.manage ? (
            <Button onClick={() => setEditing("new")} data-testid="add-expense">
              <Plus aria-hidden /> {t("add")}
            </Button>
          ) : null}
        </div>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice && !error ? <Alert>{notice}</Alert> : null}
      {!d.can.manage ? <Alert>{t("readOnly")}</Alert> : null}

      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Card>
          <CardBody>
            <p className="text-ink-muted text-[12px]">{t("total")}</p>
            <p
              className="text-brand-900 text-[22px] font-semibold tabular-nums"
              data-testid="month-total"
            >
              {formatINRFull(d.totalPaise)}
            </p>
            <p className="text-ink-muted text-[12px]">{t("count", { n: d.rows.length })}</p>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="text-ink-muted text-[12px]">{t("gst")}</p>
            <p className="text-brand-900 text-[22px] font-semibold tabular-nums">
              {formatINRFull(d.gstPaise)}
            </p>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="text-ink-muted mb-2 text-[12px]">{t("byCategory")}</p>
            <ul className="space-y-1.5 text-[13px]">
              {used.slice(0, 4).map((c) => (
                <li key={c} className="grid grid-cols-[1fr_auto] items-center gap-2">
                  <span className="text-ink-soft truncate">{tc(c)}</span>
                  <span className="text-ink font-medium tabular-nums">
                    {formatINR(d.byCategory[c])}
                  </span>
                  <span className="bg-brand-50 col-span-2 h-1.5 overflow-hidden rounded-full">
                    <span
                      className="bg-brand-600 block h-full rounded-full"
                      style={{
                        width: `${maxCat > 0n ? Math.max(3, Number((d.byCategory[c] * 100n) / maxCat)) : 0}%`,
                      }}
                    />
                  </span>
                </li>
              ))}
              {!used.length ? <li className="text-ink-muted">—</li> : null}
            </ul>
          </CardBody>
        </Card>
      </div>

      {d.rows.length ? (
        <>
          {/* Desktop: a plain table (no blur on long lists). */}
          <div className="border-line hidden overflow-hidden rounded-[22px] border bg-white md:block">
            <table className="w-full text-[14px]" data-testid="expense-table">
              <thead className="bg-ivory text-ink-muted text-left text-[12px]">
                <tr>
                  <th className="px-4 py-3 font-medium">{t("col.date")}</th>
                  <th className="px-4 py-3 font-medium">{t("col.category")}</th>
                  <th className="px-4 py-3 font-medium">{t("col.paidTo")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("col.amount")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("col.gst")}</th>
                  <th className="px-4 py-3 font-medium">{t("col.bills")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr
                    key={r.id}
                    className="border-line border-t align-top"
                    data-testid="expense-row"
                  >
                    <td className="text-ink-soft px-4 py-3 whitespace-nowrap">
                      {formatDate(r.spentOn)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-ink font-medium">{tc(r.category)}</span>
                      {r.recurring ? (
                        <span className="text-brand-700 ml-2 inline-flex items-center gap-1 text-[11px]">
                          <Repeat aria-hidden className="size-3" /> {t("recurring")}
                        </span>
                      ) : null}
                      {r.projectName ? (
                        <p className="text-ink-muted text-[12px]">
                          {t("project", { name: r.projectName })}
                        </p>
                      ) : null}
                    </td>
                    <td className="text-ink-soft px-4 py-3">
                      {r.paidTo ?? "—"}
                      {r.note ? (
                        <p className="text-ink-muted line-clamp-2 text-[12px]">{r.note}</p>
                      ) : null}
                    </td>
                    <td className="text-brand-900 px-4 py-3 text-right font-semibold tabular-nums">
                      {formatINRFull(r.amountPaise)}
                    </td>
                    <td className="text-ink-soft px-4 py-3 text-right tabular-nums">
                      {r.gstPaise > 0n ? formatINRFull(r.gstPaise) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <Bills row={r} canManage={d.can.manage} storage={d.storage} />
                    </td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      {d.can.manage ? <RowActions row={r} onEdit={() => setEditing(r)} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Phone: cards. */}
          <ul className="space-y-3 md:hidden">
            {d.rows.map((r) => (
              <li
                key={r.id}
                className="border-line rounded-[22px] border bg-white p-4"
                data-testid="expense-card"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-ink font-medium">{tc(r.category)}</p>
                    <p className="text-ink-muted text-[12px]">
                      {formatDate(r.spentOn)}
                      {r.paidTo ? ` · ${r.paidTo}` : ""}
                    </p>
                  </div>
                  <p className="text-brand-900 text-[15px] font-semibold tabular-nums">
                    {formatINRFull(r.amountPaise)}
                  </p>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Bills row={r} canManage={d.can.manage} storage={d.storage} />
                  {d.can.manage ? (
                    <span className="ml-auto">
                      <RowActions row={r} onEdit={() => setEditing(r)} />
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="glass-inset rounded-[22px] p-8 text-center">
          <p className="text-ink font-medium">{t("empty")}</p>
          <p className="text-ink-muted mt-1 text-[13px]">{t("emptyHint")}</p>
        </div>
      )}

      {editing ? (
        <ExpenseDialog
          row={editing === "new" ? null : editing}
          today={today}
          month={d.month}
          projects={d.projects}
          onOpenChange={(o) => !o && setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function RowActions({ row, onEdit }: { row: ExpenseRow; onEdit: () => void }) {
  const t = useTranslations("finance.expenses");
  const { run, pending } = useRun();
  return (
    <span className="inline-flex gap-1">
      <Button variant="ghost" size="sm" onClick={onEdit} aria-label={t("edit")}>
        <Pencil aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={pending}
        aria-label={t("delete")}
        onClick={() => {
          if (window.confirm(t("deleteConfirm")))
            run(() => deleteExpenseAction({ expenseId: row.id }));
        }}
      >
        <Trash2 aria-hidden />
      </Button>
    </span>
  );
}

function Bills({
  row,
  canManage,
  storage,
}: {
  row: ExpenseRow;
  canManage: boolean;
  storage: boolean;
}) {
  const t = useTranslations("finance.expenses");
  const { run, pending, error } = useRun();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {row.bills.map((b, i) => (
        <span key={b.id} className="bg-brand-50 inline-flex items-center rounded-full">
          <a
            href={`/api/expense-bills/${b.id}`}
            target="_blank"
            rel="noopener"
            className="text-brand-800 focus-visible:ring-brand-600 inline-flex h-10 items-center gap-1 rounded-full px-3 text-[12px] font-medium focus-visible:ring-2 focus-visible:outline-none"
          >
            <FileText aria-hidden className="size-3.5" /> {t("bill", { n: i + 1 })}
          </a>
          {canManage ? (
            <button
              type="button"
              aria-label={t("removeBill", { n: i + 1 })}
              disabled={pending}
              onClick={() => run(() => removeBillAction({ attachmentId: b.id }))}
              className="text-ink-muted hover:text-ink focus-visible:ring-brand-600 inline-flex size-10 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
            >
              <X aria-hidden className="size-3.5" />
            </button>
          ) : null}
        </span>
      ))}
      {canManage && storage && row.bills.length < 3 ? (
        <FilePicker
          label={t("addBill")}
          variant="ghost"
          pending={pending}
          testId={`bill-input-${row.id}`}
          onFile={(file) => run(() => addBillAction({ expenseId: row.id, file }))}
        />
      ) : null}
      {!row.bills.length && !(canManage && storage) ? (
        <span className="text-ink-muted">—</span>
      ) : null}
      {error ? <span className="text-[12px] text-rose-700">{error}</span> : null}
    </div>
  );
}

function ExpenseDialog({
  row,
  today,
  month,
  projects,
  onOpenChange,
}: {
  row: ExpenseRow | null;
  today: string;
  month: string;
  projects: { id: string; name: string }[];
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("finance.form");
  const tc = useTranslations("finance.category");
  const tm = useTranslations("bookings.modes");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    spentOn: row?.spentOn ?? (today.startsWith(month) ? today : `${month}-01`),
    category: row?.category ?? "office",
    amount: row ? asTyped(row.amountPaise) : "",
    gst: row ? asTyped(row.gstPaise) : "",
    paidTo: row?.paidTo ?? "",
    mode: row?.mode ?? "neft",
    reference: row?.reference ?? "",
    projectId: row?.projectId ?? "",
    note: row?.note ?? "",
    recurring: row?.recurring ?? false,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={row ? t("titleEdit") : t("titleNew")}>
        <form
          className="space-y-4"
          data-testid="expense-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(
              () =>
                row ? updateExpenseAction({ expenseId: row.id, ...f }) : createExpenseAction(f),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("spentOn")} htmlFor="ex-on" error={fieldErr("spentOn")}>
              <Input
                id="ex-on"
                type="date"
                required
                max={today}
                value={f.spentOn}
                onChange={(e) => set("spentOn", e.target.value)}
              />
            </Field>
            <Field label={t("category")} htmlFor="ex-cat" error={fieldErr("category")}>
              <Select
                id="ex-cat"
                value={f.category}
                onChange={(e) => set("category", e.target.value as typeof f.category)}
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {tc(c)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t("amount")}
              htmlFor="ex-amt"
              hint={t("amountHint")}
              error={fieldErr("amount")}
            >
              <Input
                id="ex-amt"
                required
                inputMode="decimal"
                placeholder="45,000"
                value={f.amount}
                onChange={(e) => set("amount", e.target.value)}
              />
            </Field>
            <Field label={t("gst")} htmlFor="ex-gst" hint={t("gstHint")} error={fieldErr("gst")}>
              <Input
                id="ex-gst"
                inputMode="decimal"
                placeholder="0"
                value={f.gst}
                onChange={(e) => set("gst", e.target.value)}
              />
            </Field>
            <Field label={t("paidTo")} htmlFor="ex-to" error={fieldErr("paidTo")}>
              <Input
                id="ex-to"
                maxLength={120}
                placeholder={t("paidToPlaceholder")}
                value={f.paidTo}
                onChange={(e) => set("paidTo", e.target.value)}
              />
            </Field>
            <Field label={t("mode")} htmlFor="ex-mode">
              <Select
                id="ex-mode"
                value={f.mode}
                onChange={(e) => set("mode", e.target.value as typeof f.mode)}
              >
                {MODES.map((m) => (
                  <option key={m} value={m}>
                    {tm(m)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("reference")} htmlFor="ex-ref" error={fieldErr("reference")}>
              <Input
                id="ex-ref"
                maxLength={40}
                placeholder={t("referencePlaceholder")}
                value={f.reference}
                onChange={(e) => set("reference", e.target.value)}
              />
            </Field>
            <Field label={t("project")} htmlFor="ex-proj" error={fieldErr("projectId")}>
              <Select
                id="ex-proj"
                value={f.projectId}
                onChange={(e) => set("projectId", e.target.value)}
              >
                <option value="">{t("noProject")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={t("note")} htmlFor="ex-note" error={fieldErr("note")}>
            <Textarea
              id="ex-note"
              rows={2}
              maxLength={500}
              value={f.note}
              onChange={(e) => set("note", e.target.value)}
            />
          </Field>
          <label className="glass-inset flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-4 py-2">
            <Switch
              checked={f.recurring}
              onCheckedChange={(v) => set("recurring", v)}
              aria-label={t("recurring")}
            />
            <span>
              <span className="text-ink block text-[14px]">{t("recurring")}</span>
              <span className="text-ink-muted block text-[12px]">{t("recurringHint")}</span>
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending} className={cn(pending && "opacity-70")}>
              {t("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** /design sample: the income-and-costs chart with made-up figures, and the expense row bits. */
export function FinanceSample() {
  const tc = useTranslations("finance.category");
  const t = useTranslations("finance");
  const months = ["Apr", "May", "Jun", "Jul", "Aug", "Sep"];
  const income = [6.2, 4.8, 9.1, 7.4, 3.2, 8.6];
  const costs = [3.9, 4.1, 4.4, 4.0, 4.6, 4.3];
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <IncomeCostColumns
        ariaLabel={t("chart.title")}
        incomeLabel={t("chart.income")}
        costsLabel={t("chart.costs")}
        points={months.map((m, i) => ({
          key: m,
          label: m,
          income: income[i]! * 100000,
          costs: costs[i]! * 100000,
          lines: [`${t("chart.income")} ₹${income[i]} L`, `${t("chart.costs")} ₹${costs[i]} L`],
        }))}
      />
      <ul className="space-y-2 text-[14px]">
        {(["rent", "salaries", "utilities"] as const).map((c) => (
          <li
            key={c}
            className="border-line flex items-center justify-between rounded-xl border bg-white px-3 py-2"
          >
            <span className="text-ink">
              {tc(c)}
              {c !== "utilities" ? (
                <span className="text-brand-700 ml-2 inline-flex items-center gap-1 text-[11px]">
                  <Repeat aria-hidden className="size-3" /> {t("expenses.recurring")}
                </span>
              ) : null}
            </span>
            <span className="bg-brand-50 text-brand-800 inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium">
              <FileText aria-hidden className="size-3.5" /> {t("expenses.bill", { n: 1 })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
