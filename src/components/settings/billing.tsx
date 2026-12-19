"use client";
import { CreditCard, Download, ExternalLink, Receipt } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { cancelPlanAction, payPlanAction } from "@/server/actions/billing";
import type { BillingPhase, BillingState, SubscriptionStatus } from "@/lib/billing";
import { cn } from "@/lib/cn";
import { formatDate, formatINRFull } from "@/lib/format";

export type BillingOverview = {
  status: SubscriptionStatus;
  state: BillingState;
  trialEndsAt: Date;
  paidThrough: Date | null;
  provider: "stub" | "razorpay";
  checkoutUrl: string | null;
  seats: number;
  pricePerSeatPaise: bigint;
  quote: {
    taxablePaise: bigint;
    cgstPaise: bigint;
    sgstPaise: bigint;
    igstPaise: bigint;
    totalPaise: bigint;
  };
  firm: {
    legalName: string | null;
    gstin: string | null;
    stateCode: string;
    address: string | null;
  };
  invoices: {
    id: string;
    number: string;
    status: "paid" | "due" | "void";
    invoiceDate: string;
    periodStart: string;
    periodEnd: string;
    seats: number;
    totalPaise: bigint;
  }[];
};

const PHASE_TONE: Record<BillingPhase, ChipTone> = {
  trial: "sky",
  active: "emerald",
  grace: "amber",
  read_only: "rose",
  comped: "violet",
};

/** The firm's plan at a glance: phase, the date that matters, seats × price. Shown on /design too. */
export function PlanCard({
  o,
  action,
}: {
  o: Pick<BillingOverview, "state" | "status" | "seats" | "pricePerSeatPaise" | "quote">;
  action?: React.ReactNode;
}) {
  const t = useTranslations("billing");
  const s = o.state;
  const when =
    s.phase === "trial" && s.endsAt
      ? t("trialEnds", { date: formatDate(s.endsAt), n: s.daysLeft ?? 0 })
      : s.phase === "active" && s.endsAt
        ? o.status === "cancelled"
          ? t("endsOn", { date: formatDate(s.endsAt) })
          : t("renewsOn", { date: formatDate(s.endsAt) })
        : s.phase === "grace" && s.endsAt
          ? t("graceUntil", { date: formatDate(s.endsAt) })
          : s.phase === "read_only"
            ? t("readOnlyNow")
            : t("compedNote");
  const gst = o.quote.cgstPaise + o.quote.sgstPaise + o.quote.igstPaise;
  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-brand-900 text-[15px] font-semibold">{t("planName")}</h3>
            <StatusChip tone={PHASE_TONE[s.phase]}>{t(`phases.${s.phase}`)}</StatusChip>
          </div>
          <p className="text-ink-soft text-[14px]">{when}</p>
        </div>
        {action}
      </div>
      {s.phase !== "comped" ? (
        <dl className="mt-5 grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-ink-muted text-[12px]">{t("seats")}</dt>
            <dd className="text-brand-900 text-[22px] font-semibold">{o.seats}</dd>
          </div>
          <div>
            <dt className="text-ink-muted text-[12px]">{t("perSeat")}</dt>
            <dd className="text-brand-900 text-[22px] font-semibold">
              {formatINRFull(o.pricePerSeatPaise)}
            </dd>
          </div>
          <div>
            <dt className="text-ink-muted text-[12px]">{t("monthly")}</dt>
            <dd className="text-brand-900 text-[22px] font-semibold">
              {formatINRFull(o.quote.totalPaise, { paise: true })}
            </dd>
            <dd className="text-ink-muted text-[12px]">
              {t("monthlyBreakup", {
                taxable: formatINRFull(o.quote.taxablePaise, { paise: true }),
                gst: formatINRFull(gst, { paise: true }),
              })}
            </dd>
          </div>
        </dl>
      ) : null}
    </Card>
  );
}

type Msg = { tone: "success" | "error"; text: string };

function PayButton({ o, onResult }: { o: BillingOverview; onResult: (m: Msg) => void }) {
  const t = useTranslations("billing");
  const te = useTranslations("errors");
  const [pending, start] = useTransition();
  const label = o.state.phase === "trial" ? t("payEarly") : t("payNow");
  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        loading={pending}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await payPlanAction({});
            if (!r.ok) return onResult({ tone: "error", text: te(r.error.code) });
            // Razorpay: its hosted page takes the payment, and the webhook confirms it.
            if (r.data.status === "redirect") return window.location.assign(r.data.url);
            // Shown by the panel: after the refresh this button is replaced by "Cancel plan".
            onResult({ tone: "success", text: t("paid", { number: r.data.number }) });
          })
        }
      >
        <CreditCard aria-hidden /> {label}
      </Button>
      {o.provider === "stub" ? (
        <p className="text-ink-muted max-w-xs text-right text-[12px]">{t("stubNote")}</p>
      ) : null}
    </div>
  );
}

function CancelButton() {
  const t = useTranslations("billing");
  const tc = useTranslations("common");
  const { run, pending, error } = useRun();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          {t("cancel")}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={t("cancelTitle")}
        description={t("cancelBody")}
        closeLabel={tc("close")}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => cancelPlanAction({ confirm: "CANCEL" }),
              () => setOpen(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("cancelConfirm")} htmlFor="billing-cancel">
            <Input
              id="billing-cancel"
              autoComplete="off"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>
          <div className="flex justify-end">
            <Button
              type="submit"
              variant="danger"
              disabled={pending || confirm.trim() !== "CANCEL"}
            >
              {t("cancelNow")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BillingPanel({ o, canEditFirm }: { o: BillingOverview; canEditFirm: boolean }) {
  const t = useTranslations("billing");
  const paidUp = o.status === "active" && o.state.phase === "active";
  const canPay = o.state.phase !== "comped" && !paidUp;
  const [msg, setMsg] = useState<Msg | null>(null);
  return (
    <div className="space-y-10">
      <section aria-labelledby="billing-plan" className="space-y-4">
        <div className="max-w-2xl">
          <h2 id="billing-plan" className="text-brand-900 text-xl font-semibold tracking-tight">
            {t("title")}
          </h2>
          <p className="text-ink-muted text-[13px]">{t("body")}</p>
        </div>
        {o.state.readOnly && msg?.tone !== "success" ? (
          <Alert tone="error">{t("readOnlyAlert")}</Alert>
        ) : null}
        {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        <PlanCard
          o={o}
          action={canPay ? <PayButton o={o} onResult={setMsg} /> : paidUp ? <CancelButton /> : null}
        />
        {o.checkoutUrl && canPay ? (
          <a
            href={o.checkoutUrl}
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}
          >
            <ExternalLink aria-hidden /> {t("resumeCheckout")}
          </a>
        ) : null}
        <Card className="p-5 text-[14px]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-brand-900 font-semibold">{t("billedTo")}</p>
              <p className="text-ink">{o.firm.legalName ?? t("noLegalName")}</p>
              <p className="text-ink-muted text-[13px]">
                {o.firm.gstin ? t("gstin", { gstin: o.firm.gstin }) : t("noGstin")}
                {o.firm.address ? ` · ${o.firm.address}` : ""}
              </p>
            </div>
            {canEditFirm ? (
              <Link
                href="/settings"
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
              >
                {t("editFirm")}
              </Link>
            ) : null}
          </div>
        </Card>
      </section>

      <section aria-labelledby="billing-invoices" className="space-y-4">
        <h2 id="billing-invoices" className="text-brand-900 text-xl font-semibold tracking-tight">
          {t("invoices")}
        </h2>
        {!o.invoices.length ? (
          <Card className="text-ink-soft p-6 text-[14px]">{t("noInvoices")}</Card>
        ) : (
          <ul className="space-y-3">
            {o.invoices.map((i) => (
              <li key={i.id}>
                <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center">
                  <Receipt aria-hidden className="text-brand-700 hidden size-5 sm:block" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-brand-900 font-semibold">{i.number}</span>
                      <StatusChip tone={i.status === "paid" ? "emerald" : "amber"}>
                        {t(`invoiceStatus.${i.status}`)}
                      </StatusChip>
                    </div>
                    <p className="text-ink-muted text-[12px]">
                      {t("invoiceMeta", {
                        date: formatDate(i.invoiceDate),
                        from: formatDate(i.periodStart),
                        to: formatDate(i.periodEnd),
                        seats: i.seats,
                      })}
                    </p>
                  </div>
                  <span className="text-brand-900 text-[15px] font-semibold">
                    {formatINRFull(i.totalPaise, { paise: true })}
                  </span>
                  <a
                    href={`/api/billing/invoices/${i.id}/pdf`}
                    target="_blank"
                    rel="noopener"
                    className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}
                  >
                    <Download aria-hidden /> {t("download")}
                  </a>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
