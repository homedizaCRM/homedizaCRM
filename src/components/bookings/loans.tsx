"use client";
import { Check, CircleAlert, Landmark, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import { formatDate, formatINR, formatINRFull } from "@/lib/format";
import { LOAN_CASE_STATUSES, LOAN_STEPS, rateLabel, type LoanCaseStatus } from "@/lib/loan-options";
import type { LoanChecklistItem } from "@/lib/loans";
import {
  deleteLoanAction,
  loanChecklistAction,
  loanFeeAction,
  saveLoanAction,
} from "@/server/actions/loans";
import type { LoanView } from "@/server/domain/loans";
import type { BookingLoanData, LoanDeskData } from "@/server/queries/loans";

const TONE: Record<LoanCaseStatus, ChipTone> = {
  docs_pending: "amber",
  applied: "sky",
  sanctioned: "sky",
  disbursing: "sky",
  disbursed: "emerald",
  rejected: "rose",
  withdrawn: "neutral",
};

export function LoanStatusChip({ status }: { status: LoanCaseStatus }) {
  const t = useTranslations("loans");
  return <StatusChip tone={TONE[status]}>{t(`status.${status}`)}</StatusChip>;
}

/** Rupees for a form field: "4500000" paise → "45000". */
const rupees = (p: bigint | null) => (p === null ? "" : String(p / 100n));

function LoanSteps({ status }: { status: LoanCaseStatus }) {
  const t = useTranslations("loans");
  const at = (LOAN_STEPS as readonly string[]).indexOf(status);
  return (
    <ol className="flex flex-wrap gap-x-1 gap-y-2" aria-label={t("stepsLabel")}>
      {LOAN_STEPS.map((s, i) => {
        const done = at >= 0 && i < at;
        const here = i === at;
        return (
          <li
            key={s}
            aria-current={here ? "step" : undefined}
            className={cn(
              "flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium",
              here
                ? "bg-brand-900 text-white"
                : done
                  ? "bg-brand-100 text-brand-800"
                  : "text-ink-muted bg-white/60",
            )}
          >
            {done ? <Check className="size-3.5" aria-hidden /> : null}
            {t(`status.${s}`)}
          </li>
        );
      })}
    </ol>
  );
}

function Money({
  label,
  value,
  strong,
}: {
  label: string;
  value: bigint | null;
  strong?: boolean;
}) {
  return (
    <div className="glass-inset rounded-2xl p-3">
      <dt className="text-ink-muted text-[12px]">{label}</dt>
      <dd
        className={cn("text-brand-900 mt-0.5 font-semibold", strong ? "text-kpi" : "text-[17px]")}
      >
        {value === null ? "—" : formatINR(value)}
      </dd>
    </div>
  );
}

function Checklist({
  bookingId,
  items,
  manage,
}: {
  bookingId: string;
  items: LoanChecklistItem[];
  manage: boolean;
}) {
  const t = useTranslations("loans");
  const { run, pending, error } = useRun();
  const [label, setLabel] = useState("");
  const name = (x: LoanChecklistItem) => x.label ?? t(`doc.${x.key}`);
  return (
    <div data-testid="loan-checklist">
      {error ? (
        <Alert tone="error" className="mb-2">
          {error}
        </Alert>
      ) : null}
      <ul className="grid gap-1 sm:grid-cols-2">
        {items.map((x) => (
          <li key={x.key} className="flex items-center gap-1">
            <button
              type="button"
              disabled={!manage || pending}
              aria-pressed={x.done}
              onClick={() =>
                run(() => loanChecklistAction({ op: "tick", bookingId, key: x.key, done: !x.done }))
              }
              className={cn(
                "focus-visible:ring-brand-600 flex min-h-10 flex-1 items-center gap-2 rounded-xl px-2 text-left text-[14px] focus-visible:ring-2 focus-visible:outline-none disabled:cursor-default",
                manage && "hover:bg-white/70",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-md border",
                  x.done ? "bg-brand-600 border-brand-600 text-white" : "border-line bg-white",
                )}
              >
                {x.done ? <Check className="size-3.5" /> : null}
              </span>
              <span className={cn(x.done ? "text-ink" : "text-ink-soft")}>{name(x)}</span>
              {x.done && x.doneOn ? (
                <span className="text-ink-muted ml-auto text-[11px]">{formatDate(x.doneOn)}</span>
              ) : null}
            </button>
            {manage && x.label ? (
              <button
                type="button"
                aria-label={t("removeDoc", { name: name(x) })}
                onClick={() =>
                  run(() => loanChecklistAction({ op: "remove", bookingId, key: x.key }))
                }
                className="text-ink-muted focus-visible:ring-brand-600 flex size-10 items-center justify-center rounded-xl hover:text-rose-700 focus-visible:ring-2 focus-visible:outline-none"
              >
                <X className="size-4" aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {manage ? (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => loanChecklistAction({ op: "add", bookingId, label }),
              () => setLabel(""),
            );
          }}
        >
          <Input
            aria-label={t("addDocLabel")}
            placeholder={t("addDocPlaceholder")}
            maxLength={60}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            loading={pending}
            disabled={label.trim().length < 2}
          >
            <Plus aria-hidden /> {t("addDoc")}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/** The Home loan card on a booking. */
export function HomeLoanPanel({
  d,
  bookingId,
  cancelled,
  today,
}: {
  d: BookingLoanData;
  bookingId: string;
  cancelled: boolean;
  today: string;
}) {
  const t = useTranslations("loans");
  const [edit, setEdit] = useState(false);
  const [fee, setFee] = useState(false);
  const l = d.loan;
  const manage = d.can.manage;
  return (
    <section
      className="glass-shine rounded-[var(--radius-card)] p-5"
      data-testid="home-loan"
      aria-labelledby="home-loan-title"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="home-loan-title"
          className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight"
        >
          <Landmark className="text-brand-600 size-5" aria-hidden /> {t("title")}
        </h2>
        {l && manage ? (
          <Button variant="secondary" onClick={() => setEdit(true)}>
            <Pencil aria-hidden /> {t("update")}
          </Button>
        ) : null}
      </div>
      {!l ? (
        <div>
          <p className="text-ink-soft text-[14px]">{t("none")}</p>
          {manage && !cancelled ? (
            <Button className="mt-3" onClick={() => setEdit(true)}>
              <Plus aria-hidden /> {t("start")}
            </Button>
          ) : null}
        </div>
      ) : (
        <LoanBody
          l={l}
          bookingId={bookingId}
          manage={manage}
          canFee={d.can.fee}
          onFee={() => setFee(true)}
          today={today}
        />
      )}
      {edit ? (
        <LoanDialog bookingId={bookingId} loan={l} today={today} onOpenChange={setEdit} />
      ) : null}
      {fee && l ? (
        <FeeDialog bookingId={bookingId} loan={l} today={today} onOpenChange={setFee} />
      ) : null}
    </section>
  );
}

function LoanBody({
  l,
  bookingId,
  manage,
  canFee,
  onFee,
  today,
}: {
  l: LoanView;
  bookingId: string;
  manage: boolean;
  canFee: boolean;
  onFee: () => void;
  today: string;
}) {
  const t = useTranslations("loans");
  const pct =
    l.sanctionedPaise && l.sanctionedPaise > 0n
      ? Number((l.disbursedPaise * 100n) / l.sanctionedPaise)
      : 0;
  const closed = l.status === "rejected" || l.status === "withdrawn";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-ink text-[15px] font-semibold">{l.bank}</span>
        {l.branch ? <span className="text-ink-muted text-[13px]">{l.branch}</span> : null}
        <LoanStatusChip status={l.status} />
        {l.bankerName ? (
          <span className="text-ink-muted text-[13px]">{t("banker", { name: l.bankerName })}</span>
        ) : null}
      </div>
      {closed ? (
        <Alert>{l.closedReason ? t("closedWhy", { reason: l.closedReason }) : t("closed")}</Alert>
      ) : (
        <LoanSteps status={l.status} />
      )}
      <dl className="grid grid-cols-3 gap-2">
        <Money label={t("applied")} value={l.appliedPaise} />
        <Money label={t("sanctioned")} value={l.sanctionedPaise} />
        <Money label={t("disbursed")} value={l.disbursedPaise} strong />
      </dl>
      {l.sanctionedPaise ? (
        <div>
          <div
            className="bg-brand-100 h-2 overflow-hidden rounded-full"
            role="progressbar"
            aria-label={t("paidOutBar")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <div className="bg-brand-600 h-full rounded-full" style={{ width: `${pct}%` }} />
          </div>
          <p className="text-ink-muted mt-1 text-[12px]">{t("paidOutPct", { pct })}</p>
        </div>
      ) : null}
      <ul className="text-ink-soft space-y-1 text-[13px]">
        {l.rateBps || l.tenureMonths ? (
          <li>
            {[
              l.rateBps ? rateLabel(l.rateBps) : null,
              l.tenureMonths ? t("years", { n: Math.round(l.tenureMonths / 12) }) : null,
              l.emiPaise ? t("emi", { amount: formatINRFull(l.emiPaise) }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </li>
        ) : null}
        {l.appliedOn ? <li>{t("appliedOn", { date: formatDate(l.appliedOn) })}</li> : null}
        {l.sanctionedOn ? <li>{t("sanctionedOn", { date: formatDate(l.sanctionedOn) })}</li> : null}
        {l.sanctionValidTill ? (
          <li className="flex flex-wrap items-center gap-2">
            {t("validTill", { date: formatDate(l.sanctionValidTill) })}
            {l.sanctionExpired ? (
              <StatusChip tone="rose">{t("expired")}</StatusChip>
            ) : l.sanctionEnding ? (
              <StatusChip tone="amber">{t("ending")}</StatusChip>
            ) : null}
          </li>
        ) : null}
      </ul>
      {l.nextOn ? (
        <div
          className={cn(
            "flex items-start gap-2 rounded-2xl p-3 text-[14px]",
            l.followupDue ? "bg-amber-50 text-amber-900" : "glass-inset text-ink",
          )}
          data-testid="loan-next"
        >
          {l.followupDue ? <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> : null}
          <div>
            <p className="font-medium">
              {l.nextOn < today
                ? t("nextOverdue", { date: formatDate(l.nextOn) })
                : t("nextOn", { date: formatDate(l.nextOn) })}
            </p>
            {l.nextNote ? <p className="text-[13px] opacity-90">{l.nextNote}</p> : null}
          </div>
        </div>
      ) : null}
      <div>
        <h3 className="text-ink mb-1 text-[14px] font-semibold">
          {t("docsTitle", { done: l.docsDone, total: l.docsTotal })}
        </h3>
        <p className="text-ink-muted mb-2 text-[12px]">{t("docsHint")}</p>
        <Checklist bookingId={bookingId} items={l.checklist} manage={manage} />
      </div>
      {l.feeBps > 0 || l.feeReceivedOn ? (
        <div className="border-line flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div className="text-[14px]">
            <p className="text-ink font-medium">{t("feeTitle")}</p>
            <p className="text-ink-muted text-[13px]">
              {l.feeReceivedOn && l.feeReceivedPaise !== null
                ? t("feeReceived", {
                    amount: formatINRFull(l.feeReceivedPaise),
                    date: formatDate(l.feeReceivedOn),
                  })
                : t("feeExpected", {
                    amount: formatINRFull(l.feeExpectedPaise),
                    rate: rateLabel(l.feeBps),
                  })}
            </p>
          </div>
          {canFee ? (
            <Button variant="secondary" onClick={onFee}>
              {l.feeReceivedOn ? t("feeChange") : t("feeMark")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function LoanDialog({
  bookingId,
  loan,
  today,
  onOpenChange,
}: {
  bookingId: string;
  loan: LoanView | null;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("loans");
  const { run, pending, error, fieldErr } = useRun();
  const del = useRun();
  const [f, setF] = useState({
    status: loan?.status ?? ("docs_pending" as LoanCaseStatus),
    bank: loan?.bank ?? "",
    branch: loan?.branch ?? "",
    bankerName: loan?.bankerName ?? "",
    applied: rupees(loan?.appliedPaise ?? null),
    sanctioned: rupees(loan?.sanctionedPaise ?? null),
    disbursed: loan && loan.disbursedPaise > 0n ? rupees(loan.disbursedPaise) : "",
    ratePercent: loan?.rateBps ? String(loan.rateBps / 100) : "",
    tenureYears: loan?.tenureMonths ? String(Math.round(loan.tenureMonths / 12)) : "",
    sanctionValidTill: loan?.sanctionValidTill ?? "",
    closedReason: loan?.closedReason ?? "",
    nextOn: loan?.nextOn ?? "",
    nextNote: loan?.nextNote ?? "",
    feePercent: loan?.feeBps ? String(loan.feeBps / 100) : "",
  });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  const closed = f.status === "rejected" || f.status === "withdrawn";
  const text = (
    k: keyof typeof f,
    label: string,
    props: React.ComponentProps<typeof Input> = {},
  ) => (
    <Field label={label} htmlFor={`loan-${k}`} error={fieldErr(k)}>
      <Input id={`loan-${k}`} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} />
    </Field>
  );
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={loan ? t("editTitle") : t("startTitle")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveLoanAction({
                  bookingId,
                  ...f,
                  closedReason: closed ? f.closedReason : "",
                  nextOn: closed ? "" : f.nextOn,
                  nextNote: closed ? "" : f.nextNote,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("form.status")} htmlFor="loan-status" error={fieldErr("status")}>
              <Select
                id="loan-status"
                value={f.status}
                onChange={(e) => set("status", e.target.value)}
              >
                {LOAN_CASE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
            {text("bank", t("form.bank"), {
              required: true,
              maxLength: 80,
              placeholder: t("form.bankPlaceholder"),
            })}
            {text("branch", t("form.branch"), { maxLength: 80 })}
            {text("bankerName", t("form.bankerName"), { maxLength: 80 })}
            {text("applied", t("form.applied"), { inputMode: "decimal", placeholder: "45 L" })}
            {text("sanctioned", t("form.sanctioned"), { inputMode: "decimal" })}
            {text("disbursed", t("form.disbursed"), { inputMode: "decimal" })}
            {text("sanctionValidTill", t("form.validTill"), { type: "date" })}
            {text("ratePercent", t("form.rate"), { inputMode: "decimal", placeholder: "8.5" })}
            {text("tenureYears", t("form.tenure"), { inputMode: "numeric", placeholder: "20" })}
          </div>
          {closed ? (
            text("closedReason", t("form.closedReason"), { maxLength: 300 })
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {text("nextOn", t("form.nextOn"), { type: "date", min: loan ? undefined : today })}
              {text("nextNote", t("form.nextNote"), {
                maxLength: 300,
                placeholder: t("form.nextNotePlaceholder"),
              })}
            </div>
          )}
          {text("feePercent", t("form.fee"), { inputMode: "decimal", placeholder: "0.35" })}
          <p className="text-ink-muted -mt-2 text-[12px]">{t("form.feeHint")}</p>
          <Button type="submit" className="w-full" loading={pending}>
            {loan ? t("form.save") : t("form.start")}
          </Button>
          {loan ? (
            <>
              {del.error ? <Alert tone="error">{del.error}</Alert> : null}
              <Button
                type="button"
                variant="ghost"
                className="w-full text-rose-700"
                loading={del.pending}
                onClick={() => {
                  if (window.confirm(t("deleteConfirm")))
                    del.run(
                      () => deleteLoanAction({ bookingId }),
                      () => onOpenChange(false),
                    );
                }}
              >
                <Trash2 aria-hidden /> {t("delete")}
              </Button>
            </>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FeeDialog({
  bookingId,
  loan,
  today,
  onOpenChange,
}: {
  bookingId: string;
  loan: LoanView;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("loans");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    receivedOn: loan.feeReceivedOn ?? today,
    amount:
      loan.feeReceivedPaise !== null
        ? rupees(loan.feeReceivedPaise)
        : rupees(loan.feeExpectedPaise),
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("feeDialogTitle")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => loanFeeAction({ bookingId, ...f }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("feeOn")} htmlFor="fee-on" error={fieldErr("receivedOn")}>
              <Input
                id="fee-on"
                type="date"
                max={today}
                value={f.receivedOn}
                onChange={(e) => setF({ ...f, receivedOn: e.target.value })}
              />
            </Field>
            <Field label={t("feeAmount")} htmlFor="fee-amount" error={fieldErr("amount")}>
              <Input
                id="fee-amount"
                inputMode="decimal"
                value={f.amount}
                onChange={(e) => setF({ ...f, amount: e.target.value })}
              />
            </Field>
          </div>
          <Button type="submit" className="w-full" loading={pending}>
            {t("feeSave")}
          </Button>
          {loan.feeReceivedOn ? (
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={() =>
                run(
                  () => loanFeeAction({ bookingId, receivedOn: "", amount: "" }),
                  () => onOpenChange(false),
                )
              }
            >
              {t("feeClear")}
            </Button>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Bookings → Loans ------------------------------------------------------------------------------

export function LoanDesk({ data, today }: { data: LoanDeskData; today: string }) {
  const t = useTranslations("loans");
  if (!data.rows.length)
    return (
      <p className="text-ink-muted glass-shine rounded-[var(--radius-card)] p-5 text-[14px]">
        {t("desk.empty")}
      </p>
    );
  const next = (r: LoanDeskData["rows"][number]) =>
    r.nextOn ? (
      <span className={cn(r.followupDue && "font-medium text-amber-800")}>
        {r.nextOn < today
          ? t("desk.overdue", { date: formatDate(r.nextOn) })
          : formatDate(r.nextOn)}
      </span>
    ) : (
      "—"
    );
  return (
    <>
      <div className="hidden md:block">
        <Table data-testid="loan-desk">
          <THead>
            <TR>
              <TH>{t("desk.buyer")}</TH>
              <TH>{t("desk.bank")}</TH>
              <TH>{t("desk.stage")}</TH>
              <TH className="text-right">{t("sanctioned")}</TH>
              <TH className="text-right">{t("disbursed")}</TH>
              <TH>{t("desk.docs")}</TH>
              <TH>{t("desk.next")}</TH>
              <TH>{t("desk.owner")}</TH>
            </TR>
          </THead>
          <TBody>
            {data.rows.map((r) => (
              <TR key={r.id} data-testid="loan-row">
                <TD>
                  <Link
                    href={`/bookings/${r.bookingId}`}
                    className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                  >
                    {r.buyerName}
                  </Link>
                  {r.unit ? <p className="text-ink-muted text-[12px]">{r.unit}</p> : null}
                </TD>
                <TD>{r.bank}</TD>
                <TD>
                  <span className="flex flex-wrap items-center gap-1">
                    <LoanStatusChip status={r.status} />
                    {r.sanctionEnding ? <StatusChip tone="amber">{t("ending")}</StatusChip> : null}
                  </span>
                </TD>
                <TD className="text-right">
                  {r.sanctionedPaise ? formatINR(r.sanctionedPaise) : "—"}
                </TD>
                <TD className="text-right">
                  {r.disbursedPaise > 0n ? formatINR(r.disbursedPaise) : "—"}
                </TD>
                <TD>{t("desk.docsCount", { done: r.docsDone, total: r.docsTotal })}</TD>
                <TD>{next(r)}</TD>
                <TD>{r.ownerName ?? "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      <ul className="space-y-3 md:hidden">
        {data.rows.map((r) => (
          <li key={r.id} className="glass-shine rounded-[var(--radius-card)] p-4">
            <div className="flex items-start justify-between gap-2">
              <Link
                href={`/bookings/${r.bookingId}`}
                className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                {r.buyerName}
              </Link>
              <LoanStatusChip status={r.status} />
            </div>
            <p className="text-ink-muted text-[13px]">
              {[r.bank, r.unit].filter(Boolean).join(" · ")}
            </p>
            <p className="text-ink-soft mt-1 text-[13px]">
              {t("desk.docsCount", { done: r.docsDone, total: r.docsTotal })} · {t("desk.next")}:{" "}
              {next(r)}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
