"use client";
import { Download, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { typedAmount } from "@/components/inventory/dialogs";
import { useRun } from "@/components/leads/lead-panels";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  cancelInvoiceAction,
  deleteInvoiceDraftAction,
  issueInvoiceAction,
  recordInvoicePaymentAction,
  saveInvoiceDraftAction,
} from "@/server/actions/bookings";
import type { InvoiceDetail } from "@/server/queries/bookings";
import { formatDate, formatINRFull, parseINR } from "@/lib/format";
import { GST_STATE_CODES } from "@/lib/gst";
import { invoiceTotals } from "@/lib/invoice";
import { PAYMENT_MODES } from "./chips";

const GST_RATES = [1800, 1200, 500, 0] as const;
const STATES = Object.entries(GST_STATE_CODES).sort((a, b) => a[1].localeCompare(b[1]));

function StateSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {STATES.map(([code, name]) => (
        <option key={code} value={code}>
          {name} ({code})
        </option>
      ))}
    </Select>
  );
}

/** Totals block shared by the draft editor (live) and the issued view. */
export function InvoiceTotals({
  taxable,
  cgst,
  sgst,
  igst,
  total,
  gstBps,
}: {
  taxable: bigint;
  cgst: bigint;
  sgst: bigint;
  igst: bigint;
  total: bigint;
  gstBps: number;
}) {
  const t = useTranslations("bookings.invoice");
  const half = `${Number((gstBps / 200).toFixed(2))}%`;
  const full = `${Number((gstBps / 100).toFixed(2))}%`;
  const rows: [string, bigint][] = [[t("totals.taxable"), taxable]];
  if (igst > 0n) rows.push([`${t("totals.igst")} ${full}`, igst]);
  if (cgst > 0n || sgst > 0n) {
    rows.push([`${t("totals.cgst")} ${half}`, cgst]);
    rows.push([`${t("totals.sgst")} ${half}`, sgst]);
  }
  return (
    <dl className="ml-auto w-full max-w-xs space-y-1.5 text-[14px]">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4">
          <dt className="text-ink-muted">{k}</dt>
          <dd className="text-ink tabular-nums">{formatINRFull(v, { paise: true })}</dd>
        </div>
      ))}
      <div className="bg-brand-900 flex justify-between gap-4 rounded-xl px-3 py-2 text-white">
        <dt className="font-medium">{t("totals.total")}</dt>
        <dd className="text-[17px] font-semibold tabular-nums">
          {formatINRFull(total, { paise: true })}
        </dd>
      </div>
    </dl>
  );
}

// ---- Draft editor ----------------------------------------------------------------------------------

export function InvoiceDraftEditor({ d, today }: { d: InvoiceDetail; today: string }) {
  const t = useTranslations("bookings.invoice");
  const router = useRouter();
  const inv = d.invoice;
  const { run, pending, error, fieldErr } = useRun();
  const del = useRun();
  const [issuing, setIssuing] = useState(false);
  const [f, setF] = useState({
    billedName: inv.billedName,
    billedGstin: inv.billedGstin ?? "",
    billedStateCode: inv.billedStateCode,
    billedAddress: inv.billedAddress ?? "",
    placeOfSupply: inv.placeOfSupply,
    gstBps: String(inv.gstBps),
    sac: inv.sac,
    dueDate: inv.dueDate ?? "",
    notes: inv.notes ?? "",
  });
  const [lines, setLines] = useState(
    d.lines.length
      ? d.lines.map((l) => ({ description: l.description, amount: typedAmount(l.amountPaise) }))
      : [{ description: "", amount: "" }],
  );
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const live = invoiceTotals(
    lines.map((l) => ({ amountPaise: parseINR(l.amount) ?? 0n })),
    Number(f.gstBps),
    inv.supplierStateCode,
    f.placeOfSupply,
  );
  const save = (after?: () => void) =>
    run(
      () =>
        saveInvoiceDraftAction({
          invoiceId: inv.id,
          ...f,
          gstBps: Number(f.gstBps),
          lines,
        }),
      after,
    );
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      <section className="glass-shine grid gap-4 rounded-[var(--radius-card)] p-5 sm:grid-cols-2">
        <Field label={t("billedName")} htmlFor="iv-name" error={fieldErr("billedName")}>
          <Input
            id="iv-name"
            required
            maxLength={120}
            value={f.billedName}
            onChange={(e) => set("billedName", e.target.value)}
          />
        </Field>
        <Field label={t("billedGstin")} htmlFor="iv-gstin" error={fieldErr("billedGstin")}>
          <Input
            id="iv-gstin"
            maxLength={15}
            className="uppercase"
            value={f.billedGstin}
            onChange={(e) => set("billedGstin", e.target.value)}
          />
        </Field>
        <Field label={t("billedState")} htmlFor="iv-bstate">
          <StateSelect
            id="iv-bstate"
            value={f.billedStateCode}
            onChange={(v) => setF((s) => ({ ...s, billedStateCode: v, placeOfSupply: v }))}
          />
        </Field>
        <Field label={t("placeOfSupply")} htmlFor="iv-pos">
          <StateSelect
            id="iv-pos"
            value={f.placeOfSupply}
            onChange={(v) => set("placeOfSupply", v)}
          />
        </Field>
        <Field
          label={t("billedAddress")}
          htmlFor="iv-addr"
          error={fieldErr("billedAddress")}
          className="sm:col-span-2"
        >
          <Textarea
            id="iv-addr"
            rows={2}
            maxLength={300}
            value={f.billedAddress}
            onChange={(e) => set("billedAddress", e.target.value)}
          />
        </Field>
        <Field label={t("gst")} htmlFor="iv-gst">
          <Select id="iv-gst" value={f.gstBps} onChange={(e) => set("gstBps", e.target.value)}>
            {GST_RATES.map((r) => (
              <option key={r} value={r}>
                {r ? `${r / 100}%` : t("gstNone")}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("sac")} htmlFor="iv-sac" error={fieldErr("sac")}>
            <Input
              id="iv-sac"
              required
              value={f.sac}
              onChange={(e) => set("sac", e.target.value)}
            />
          </Field>
          <Field label={t("dueDate")} htmlFor="iv-due" error={fieldErr("dueDate")}>
            <Input
              id="iv-due"
              type="date"
              value={f.dueDate}
              onChange={(e) => set("dueDate", e.target.value)}
            />
          </Field>
        </div>
      </section>

      <section className="glass-shine rounded-[var(--radius-card)] p-5">
        <h2 className="text-brand-900 mb-3 text-xl font-semibold tracking-tight">{t("lines")}</h2>
        <div className="space-y-3">
          {lines.map((l, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2 sm:flex-nowrap">
              <Field
                label={t("line")}
                htmlFor={`iv-l${i}`}
                className="min-w-0 flex-1 basis-full sm:basis-auto"
                error={fieldErr(`lines.${i}.description`)}
              >
                <Input
                  id={`iv-l${i}`}
                  required
                  maxLength={300}
                  value={l.description}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)),
                    )
                  }
                />
              </Field>
              <Field
                label={t("amount")}
                htmlFor={`iv-a${i}`}
                className="w-40 flex-1 sm:flex-none"
                error={fieldErr(`lines.${i}.amount`)}
              >
                <Input
                  id={`iv-a${i}`}
                  required
                  inputMode="decimal"
                  value={l.amount}
                  onChange={(e) =>
                    setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))
                  }
                />
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("removeLine")}
                disabled={lines.length === 1}
                onClick={() => setLines(lines.filter((_, j) => j !== i))}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
        </div>
        {lines.length < 10 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-2"
            onClick={() => setLines([...lines, { description: "", amount: "" }])}
          >
            <Plus aria-hidden /> {t("addLine")}
          </Button>
        ) : null}
        <p className="text-ink-muted mt-4 mb-2 text-right text-[12px]">
          {inv.supplierStateCode === f.placeOfSupply ? t("split.intra") : t("split.inter")}
        </p>
        <InvoiceTotals
          taxable={live.taxablePaise}
          cgst={live.cgstPaise}
          sgst={live.sgstPaise}
          igst={live.igstPaise}
          total={live.totalPaise}
          gstBps={Number(f.gstBps)}
        />
      </section>

      <Field label={t("notes")} htmlFor="iv-notes" error={fieldErr("notes")}>
        <Textarea
          id="iv-notes"
          rows={2}
          maxLength={500}
          value={f.notes}
          onChange={(e) => set("notes", e.target.value)}
        />
      </Field>

      {del.error ? <Alert tone="error">{del.error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" loading={pending}>
          {t("saveDraft")}
        </Button>
        <Button type="button" disabled={pending} onClick={() => save(() => setIssuing(true))}>
          {t("issue")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="text-rose-700 sm:ml-auto"
          disabled={del.pending}
          onClick={() => {
            if (window.confirm(t("deleteConfirm")))
              del.run(
                () => deleteInvoiceDraftAction({ invoiceId: inv.id }),
                () =>
                  router.push(
                    inv.bookingId
                      ? `/bookings/${inv.bookingId}`
                      : inv.leaseId
                        ? "/inventory?tab=leases"
                        : inv.resaleDealId
                          ? `/inventory/resale/${inv.resaleDealId}`
                          : "/bookings?tab=invoices",
                  ),
              );
          }}
        >
          {t("deleteDraft")}
        </Button>
      </div>
      {issuing ? (
        <IssueDialog
          invoiceId={inv.id}
          today={today}
          onOpenChange={(o) => !o && setIssuing(false)}
        />
      ) : null}
    </form>
  );
}

function IssueDialog({
  invoiceId,
  today,
  onOpenChange,
}: {
  invoiceId: string;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("bookings.invoice");
  const { run, pending, error, fieldErr } = useRun();
  const [date, setDate] = useState(today);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("issueTitle")} description={t("issueBody")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => issueInvoiceAction({ invoiceId, invoiceDate: date }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("invoiceDate")} htmlFor="is-date" error={fieldErr("invoiceDate")}>
            <Input
              id="is-date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("confirmIssue")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Issued invoice --------------------------------------------------------------------------------

export function PdfLink({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations("bookings.invoice");
  return (
    <a
      href={`/api/invoices/${invoiceId}/pdf`}
      target="_blank"
      rel="noopener"
      className={buttonVariants({ variant: "secondary" })}
    >
      <Download aria-hidden /> {t("pdf")}
    </a>
  );
}

export function InvoicePayments({ d, today }: { d: InvoiceDetail; today: string }) {
  const t = useTranslations("bookings.invoice");
  const tm = useTranslations("bookings.modes");
  const inv = d.invoice;
  const [recording, setRecording] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const balance = inv.totalPaise - d.settledPaise;
  const open = inv.status === "issued" || inv.status === "part_paid";
  return (
    <section className="glass-shine rounded-[var(--radius-card)] p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("payments")}</h2>
        <span className="text-ink-soft text-[13px]">
          {balance > 0n
            ? t("balance", { amount: formatINRFull(balance, { paise: true }) })
            : t("settled")}
        </span>
      </div>
      {d.payments.length ? (
        <ul className="divide-line divide-y">
          {d.payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 py-2.5 text-[14px]">
              <span className="text-ink flex-1">
                {formatDate(p.receivedOn)}
                {p.mode ? <span className="text-ink-muted"> · {tm(p.mode)}</span> : null}
              </span>
              {p.tdsPaise > 0n ? (
                <span className="text-ink-muted order-last w-full text-[12px]">
                  {t("tds")} {formatINRFull(p.tdsPaise, { paise: true })} ·{" "}
                  {p.tdsCertificateOn
                    ? t("tdsCertificate", { date: formatDate(p.tdsCertificateOn) })
                    : t("tdsCertificateAwaited")}
                </span>
              ) : null}
              <span className="text-price font-semibold">
                {formatINRFull(p.amountPaise, { paise: true })}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-muted text-[14px]">{t("noPayments")}</p>
      )}
      {d.can.manage && open ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => setRecording(true)}>{t("record")}</Button>
          {d.payments.length === 0 ? (
            <Button variant="ghost" className="text-rose-700" onClick={() => setCancelling(true)}>
              {t("cancel")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {recording ? (
        <RecordPaymentDialog
          invoiceId={inv.id}
          balance={balance}
          today={today}
          onOpenChange={(o) => !o && setRecording(false)}
        />
      ) : null}
      {cancelling ? (
        <CancelInvoiceDialog invoiceId={inv.id} onOpenChange={(o) => !o && setCancelling(false)} />
      ) : null}
    </section>
  );
}

function RecordPaymentDialog({
  invoiceId,
  balance,
  today,
  onOpenChange,
}: {
  invoiceId: string;
  balance: bigint;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("bookings.invoice");
  const tm = useTranslations("bookings.modes");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    amount: typedAmount(balance > 0n ? balance : 0n),
    tds: "",
    receivedOn: today,
    mode: "neft",
    reference: "",
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("recordTitle")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                recordInvoicePaymentAction({
                  invoiceId,
                  amount: f.amount,
                  tds: f.tds,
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
            <Field label={t("amount2")} htmlFor="ip-amount" error={fieldErr("amount")}>
              <Input
                id="ip-amount"
                required
                inputMode="decimal"
                value={f.amount}
                onChange={(e) => setF({ ...f, amount: e.target.value })}
              />
            </Field>
            <Field label={t("tds")} htmlFor="ip-tds" error={fieldErr("tds")}>
              <Input
                id="ip-tds"
                inputMode="decimal"
                value={f.tds}
                onChange={(e) => setF({ ...f, tds: e.target.value })}
              />
            </Field>
            <Field label={t("receivedOn")} htmlFor="ip-date" error={fieldErr("receivedOn")}>
              <Input
                id="ip-date"
                type="date"
                required
                value={f.receivedOn}
                onChange={(e) => setF({ ...f, receivedOn: e.target.value })}
              />
            </Field>
            <Field label={t("mode")} htmlFor="ip-mode">
              <Select
                id="ip-mode"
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
          </div>
          <Field label={t("reference")} htmlFor="ip-ref" error={fieldErr("reference")}>
            <Input
              id="ip-ref"
              maxLength={40}
              value={f.reference}
              onChange={(e) => setF({ ...f, reference: e.target.value })}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("record")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelInvoiceDialog({
  invoiceId,
  onOpenChange,
}: {
  invoiceId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("bookings.invoice");
  const { run, pending, error, fieldErr } = useRun();
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("cancelTitle")} description={t("cancelBody")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => cancelInvoiceAction({ invoiceId, reason }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("reason")} htmlFor="ci-reason" error={fieldErr("reason")}>
            <Input
              id="ci-reason"
              required
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              className="flex-1"
              onClick={() => onOpenChange(false)}
            >
              {t("keep")}
            </Button>
            <Button type="submit" variant="danger" className="flex-1" loading={pending}>
              {t("confirmCancel")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
