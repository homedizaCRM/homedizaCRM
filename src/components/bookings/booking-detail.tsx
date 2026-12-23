"use client";
import { Check, FileText, HardHat, Paperclip, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FilePicker } from "@/components/crm/file-picker";
import { StatusChip } from "@/components/crm/status-chip";
import { typedAmount } from "@/components/inventory/dialogs";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  createInvoiceAction,
  deletePaymentAction,
  receivePaymentAction,
  removeReceiptAction,
  savePaymentAction,
  setBookingStageAction,
  uploadReceiptAction,
} from "@/server/actions/bookings";
import type { BookingDetail } from "@/server/queries/bookings";
import { cn } from "@/lib/cn";
import { formatDate, formatINR, formatINRFull } from "@/lib/format";
import { BOOKING_STAGES, InvoiceStatusChip, PAYMENT_MODES } from "./chips";

// ---- Stage stepper ---------------------------------------------------------------------------------

export function StageStepper({
  bookingId,
  stage,
  canManage,
}: {
  bookingId: string;
  stage: BookingDetail["booking"]["stage"];
  canManage: boolean;
}) {
  const t = useTranslations("bookings");
  const { run, pending, error } = useRun();
  const at = stage === "cancelled" ? -1 : BOOKING_STAGES.indexOf(stage);
  return (
    <div>
      {error ? (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      ) : null}
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <ol
          className="grid min-w-[34rem] grid-cols-6 gap-1 sm:min-w-0"
          aria-label={t("detail.stageTitle")}
        >
          {BOOKING_STAGES.map((s, i) => {
            const done = i <= at;
            const current = i === at;
            const label = t(`stage.${s}`);
            const body = (
              <>
                <span
                  className={cn(
                    "inline-flex size-7 items-center justify-center rounded-full text-[12px] font-semibold transition-colors",
                    done ? "bg-brand-900 text-white" : "bg-brand-50 text-brand-700",
                    current && "ring-mint ring-4",
                  )}
                >
                  {done ? <Check className="size-3.5" aria-hidden /> : i + 1}
                </span>
                <span
                  className={cn(
                    "mt-1.5 block text-[11px] leading-tight sm:text-[12px]",
                    done ? "text-brand-900 font-medium" : "text-ink-muted",
                  )}
                >
                  {label}
                </span>
              </>
            );
            return (
              <li key={s} className="relative text-center">
                {i > 0 ? (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-3.5 right-1/2 h-0.5 w-full -translate-y-1/2",
                      i <= at ? "bg-brand-900" : "bg-brand-100",
                    )}
                  />
                ) : null}
                {canManage && stage !== "cancelled" && !current ? (
                  <button
                    type="button"
                    disabled={pending}
                    aria-label={t("detail.moveTo", { stage: label })}
                    onClick={() => run(() => setBookingStageAction({ bookingId, stage: s }))}
                    className="focus-visible:ring-brand-600 relative z-10 flex w-full flex-col items-center rounded-xl py-1 focus-visible:ring-2 focus-visible:outline-none"
                  >
                    {body}
                  </button>
                ) : (
                  <div
                    className="relative z-10 flex flex-col items-center py-1"
                    aria-current={current ? "step" : undefined}
                  >
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

// ---- Buyer payment schedule ------------------------------------------------------------------------

type Payment = BookingDetail["payments"][number];

type StageOption = BookingDetail["stages"][number];

export function PaymentSchedule({
  bookingId,
  payments,
  canManage,
  today,
  stages = [],
}: {
  bookingId: string;
  payments: Payment[];
  canManage: boolean;
  today: string;
  /** M45: construction stages an installment can wait on. */
  stages?: StageOption[];
}) {
  const t = useTranslations("bookings.payments");
  const tm = useTranslations("bookings.modes");
  const { run, pending, error, fieldErr } = useRun();
  const [editing, setEditing] = useState<Payment | "new" | null>(null);
  const [receiving, setReceiving] = useState<Payment | null>(null);
  const total = payments.reduce((s, p) => s + p.amountPaise, 0n);
  const received = payments.reduce((s, p) => s + p.receivedPaise, 0n);
  const state = (p: Payment) =>
    p.receivedPaise >= p.amountPaise
      ? "paid"
      : p.dueOn && p.dueOn < today
        ? "overdue"
        : p.receivedPaise > 0n
          ? "part"
          : "due";
  const tone = { paid: "emerald", part: "amber", due: "sky", overdue: "rose" } as const;
  return (
    <section className="glass-shine rounded-[var(--radius-card)] p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
          <p className="text-ink-muted mt-0.5 max-w-xl text-[13px]">{t("subtitle")}</p>
        </div>
        {canManage ? (
          <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
            <Plus aria-hidden /> {t("add")}
          </Button>
        ) : null}
      </div>
      {error || fieldErr("file") ? (
        <Alert tone="error" className="mb-3">
          {fieldErr("file") ?? error}
        </Alert>
      ) : null}
      {payments.length ? (
        <>
          <div className="bg-brand-50 mb-3 h-2 overflow-hidden rounded-full" aria-hidden>
            <div
              className="bg-brand-600 h-full rounded-full"
              style={{
                width: `${total > 0n ? Math.min(100, Number((received * 100n) / total)) : 0}%`,
              }}
            />
          </div>
          <p className="text-ink-soft mb-3 text-[13px]">
            {t("totals", { total: formatINR(total), received: formatINR(received) })}
          </p>
          <ul className="divide-line divide-y">
            {payments.map((p) => {
              const s = state(p);
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-3">
                  <div className="min-w-40 flex-1">
                    <p className="text-ink text-[14px] font-medium">{p.label}</p>
                    {p.stageName ? (
                      <p
                        className="text-ink-soft flex items-center gap-1 text-[12px]"
                        data-testid="payment-stage"
                      >
                        <HardHat className="text-brand-600 size-3.5" aria-hidden />
                        {p.dueOn
                          ? t("demanded", { stage: p.stageName })
                          : t("waiting", { stage: p.stageName })}
                      </p>
                    ) : null}
                    <p className="text-ink-muted text-[12px]">
                      {p.dueOn ? formatDate(p.dueOn) : p.stageName ? t("whenDone") : "—"}
                      {p.receivedOn
                        ? ` · ${t("received")} ${formatDate(p.receivedOn)}${p.mode ? ` · ${tm(p.mode)}` : ""}`
                        : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-price text-[15px] font-semibold">
                      {formatINRFull(p.amountPaise)}
                    </p>
                    {p.receivedPaise > 0n && p.receivedPaise < p.amountPaise ? (
                      <p className="text-ink-muted text-[12px]">
                        {t("received")} {formatINRFull(p.receivedPaise)}
                      </p>
                    ) : null}
                  </div>
                  <StatusChip tone={tone[s]}>{t(`status.${s}`)}</StatusChip>
                  {canManage ? (
                    <span className="flex gap-1">
                      {s !== "paid" ? (
                        <Button variant="outline" size="sm" onClick={() => setReceiving(p)}>
                          {t("receive")}
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("edit")}
                        onClick={() => setEditing(p)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("delete")}
                        disabled={pending}
                        onClick={() => {
                          if (window.confirm(t("deleteConfirm")))
                            run(() => deletePaymentAction({ paymentId: p.id }));
                        }}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </span>
                  ) : null}
                  {p.receipts.length || canManage || (p.demandedOn && p.dueOn) ? (
                    <div className="flex w-full flex-wrap items-center gap-2">
                      {p.demandedOn && p.dueOn ? (
                        <a
                          href={`/api/demands/${p.id}`}
                          target="_blank"
                          rel="noopener"
                          data-testid="demand-letter"
                          className="glass-inset text-brand-900 focus-visible:ring-brand-600 inline-flex min-h-8 items-center gap-1 rounded-full px-3 text-[12px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                        >
                          <FileText className="size-3.5" aria-hidden /> {t("demandLetter")}
                        </a>
                      ) : null}
                      {p.receipts.map((r) => (
                        <span
                          key={r.id}
                          className="glass-inset inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1 pl-3 text-[12px]"
                        >
                          <a
                            href={`/api/bookings/receipts/${r.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-brand-900 focus-visible:ring-brand-600 inline-flex min-h-8 items-center gap-1 truncate rounded-full hover:underline focus-visible:ring-2 focus-visible:outline-none"
                          >
                            <Paperclip className="size-3.5 shrink-0" aria-hidden />
                            <span className="truncate">{r.name}</span>
                          </a>
                          {canManage ? (
                            <button
                              type="button"
                              disabled={pending}
                              aria-label={t("removeReceipt", { name: r.name })}
                              onClick={() => {
                                if (window.confirm(t("removeReceiptConfirm")))
                                  run(() => removeReceiptAction({ attachmentId: r.id }));
                              }}
                              className="text-ink-muted focus-visible:ring-brand-600 inline-flex size-8 items-center justify-center rounded-full hover:text-rose-700 focus-visible:ring-2 focus-visible:outline-none"
                            >
                              <X className="size-3.5" aria-hidden />
                            </button>
                          ) : null}
                        </span>
                      ))}
                      {canManage && p.receipts.length < 5 ? (
                        <FilePicker
                          label={t("addReceipt")}
                          variant="ghost"
                          pending={pending}
                          testId={`receipt-input-${p.id}`}
                          onFile={(file) =>
                            run(() => uploadReceiptAction({ paymentId: p.id, file }))
                          }
                        />
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="text-ink-muted glass-inset rounded-2xl p-4 text-[14px]">{t("empty")}</p>
      )}
      {editing ? (
        <PaymentDialog
          stages={stages}
          bookingId={bookingId}
          payment={editing === "new" ? null : editing}
          onOpenChange={(o) => !o && setEditing(null)}
        />
      ) : null}
      {receiving ? (
        <ReceiveDialog
          payment={receiving}
          today={today}
          onOpenChange={(o) => !o && setReceiving(null)}
        />
      ) : null}
    </section>
  );
}

function PaymentDialog({
  bookingId,
  payment,
  stages,
  onOpenChange,
}: {
  stages: StageOption[];
  bookingId: string;
  payment: Payment | null;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("bookings.payments");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    label: payment?.label ?? "",
    dueOn: payment?.dueOn ?? "",
    amount: payment ? typedAmount(payment.amountPaise) : "",
    stageId: payment?.stageId ?? "",
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={payment ? t("edit") : t("add")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                savePaymentAction({
                  ...(payment ? { id: payment.id } : {}),
                  bookingId,
                  ...f,
                  stageId: f.stageId || null,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={t("label")}
            htmlFor="pm-label"
            hint={t("labelHint")}
            error={fieldErr("label")}
          >
            <Input
              id="pm-label"
              required
              maxLength={80}
              value={f.label}
              onChange={(e) => setF({ ...f, label: e.target.value })}
            />
          </Field>
          {stages.length ? (
            <Field
              label={t("stage")}
              htmlFor="pm-stage"
              hint={t("stageHint")}
              error={fieldErr("stageId")}
            >
              <Select
                id="pm-stage"
                value={f.stageId}
                onChange={(e) => setF({ ...f, stageId: e.target.value })}
              >
                <option value="">{t("noStage")}</option>
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.completedOn ? t("stageDone", { stage: s.name }) : s.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("due")} htmlFor="pm-due" error={fieldErr("dueOn")}>
              <Input
                id="pm-due"
                type="date"
                value={f.dueOn}
                onChange={(e) => setF({ ...f, dueOn: e.target.value })}
              />
            </Field>
            <Field label={t("amount")} htmlFor="pm-amount" error={fieldErr("amount")}>
              <Input
                id="pm-amount"
                required
                inputMode="decimal"
                value={f.amount}
                onChange={(e) => setF({ ...f, amount: e.target.value })}
              />
            </Field>
          </div>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReceiveDialog({
  payment,
  today,
  onOpenChange,
}: {
  payment: Payment;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("bookings.payments");
  const tm = useTranslations("bookings.modes");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    amount: typedAmount(payment.amountPaise - payment.receivedPaise),
    receivedOn: today,
    mode: "neft",
    reference: "",
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("receiveTitle")} description={payment.label}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                receivePaymentAction({
                  paymentId: payment.id,
                  amount: f.amount,
                  receivedOn: f.receivedOn,
                  mode: PAYMENT_MODES.find((m) => m === f.mode) ?? "other",
                  reference: f.reference,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("amount")} htmlFor="rc-amount" error={fieldErr("amount")}>
              <Input
                id="rc-amount"
                required
                inputMode="decimal"
                value={f.amount}
                onChange={(e) => setF({ ...f, amount: e.target.value })}
              />
            </Field>
            <Field label={t("receivedOn")} htmlFor="rc-date" error={fieldErr("receivedOn")}>
              <Input
                id="rc-date"
                type="date"
                required
                value={f.receivedOn}
                onChange={(e) => setF({ ...f, receivedOn: e.target.value })}
              />
            </Field>
            <Field label={t("mode")} htmlFor="rc-mode">
              <Select
                id="rc-mode"
                value={f.mode}
                onChange={(e) => setF({ ...f, mode: e.target.value })}
              >
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {tm(m)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("reference")} htmlFor="rc-ref" error={fieldErr("reference")}>
              <Input
                id="rc-ref"
                maxLength={40}
                value={f.reference}
                onChange={(e) => setF({ ...f, reference: e.target.value })}
              />
            </Field>
          </div>
          <Button type="submit" className="w-full" loading={pending}>
            {t("receive")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Brokerage -------------------------------------------------------------------------------------

export function CommissionPanel({ d }: { d: BookingDetail }) {
  const t = useTranslations("bookings.commission");
  const ti = useTranslations("bookings.invoices");
  const router = useRouter();
  const { run, pending, error } = useRun();
  const b = d.booking;
  const invoiced = b.commissionPaise - d.commissionLeftPaise;
  return (
    <section className="glass-shine rounded-[var(--radius-card)] p-5">
      <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
      <p className="text-ink-muted text-[13px]">
        {t("rate", { percent: `${Number((b.commissionBps / 100).toFixed(2))}%` })}
      </p>
      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        {(
          [
            ["earned", b.commissionPaise],
            ["invoiced", invoiced],
            ["left", d.commissionLeftPaise],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="glass-inset rounded-2xl px-2 py-3">
            <dt className="text-ink-muted text-[11px]">{t(k)}</dt>
            <dd className="text-price mt-0.5 text-[15px] font-semibold whitespace-nowrap">
              {formatINR(v)}
            </dd>
          </div>
        ))}
      </dl>
      {error ? (
        <Alert tone="error" className="mt-3">
          {error}
        </Alert>
      ) : null}
      {d.can.invoice && b.stage !== "cancelled" && b.stage !== "tentative" ? (
        d.commissionLeftPaise > 0n ? (
          <Button
            className="mt-4 w-full"
            loading={pending}
            onClick={() =>
              run(() =>
                createInvoiceAction({ bookingId: b.id }).then((r) => {
                  if (r.ok) router.push(`/bookings/invoices/${r.data.id}`);
                  return r;
                }),
              )
            }
          >
            <FileText aria-hidden /> {t("raise")}
          </Button>
        ) : (
          <p className="text-ink-muted mt-4 text-center text-[13px]">{t("noneLeft")}</p>
        )
      ) : null}
      {d.invoices.length ? (
        <>
          <h3 className="text-ink mt-5 mb-2 text-[13px] font-semibold">{t("invoices")}</h3>
          <ul className="divide-line divide-y">
            {d.invoices.map((i) => (
              <li key={i.id}>
                <Link
                  href={`/bookings/invoices/${i.id}`}
                  className="hover:bg-brand-50/60 focus-visible:ring-brand-600 -mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span className="text-brand-900 flex-1 text-[14px] font-medium">
                    {i.number ?? ti("draftNumber")}
                  </span>
                  <span className="text-ink-soft text-[13px]">{formatINR(i.totalPaise)}</span>
                  <InvoiceStatusChip status={i.status} />
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
