"use client";
import { CalendarClock, FileDown, FileText, MessageSquarePlus, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { AGEING_BUCKETS, type AgeingBucket } from "@/lib/collections";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime, formatINR, formatINRFull } from "@/lib/format";
import { addFollowupAction, tdsCertificateAction } from "@/server/actions/collections";
import type { CollectionsData, InvoiceFollowupsData } from "@/server/queries/collections";

const BUCKET_TONE: Record<AgeingBucket, ChipTone> = {
  notDue: "sky",
  d1_30: "amber",
  d31_60: "rose",
  d61_90: "rose",
  d90plus: "rose",
};

function Section({
  title,
  icon: Icon,
  testId,
  children,
  aside,
}: {
  title: string;
  icon: typeof FileText;
  testId: string;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <section data-testid={testId} className="mb-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Icon className="text-brand-600 size-5" aria-hidden /> {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function AgeChip({ bucket, days }: { bucket: AgeingBucket; days: number }) {
  const t = useTranslations("collections");
  return (
    <StatusChip tone={BUCKET_TONE[bucket]}>
      {bucket === "notDue" ? t("notDue") : t("daysLate", { n: days })}
    </StatusChip>
  );
}

/** Ageing of everything still owed: five tiles from not due to 90+ days late. */
export function AgeingTiles({ totals }: { totals: CollectionsData["totals"] }) {
  const t = useTranslations("collections");
  return (
    <ul className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-testid="ageing">
      {AGEING_BUCKETS.map((b) => (
        <li key={b} className="glass-inset rounded-xl p-4">
          <p className="text-ink-muted flex items-center gap-1.5 text-[12px] font-medium">
            <span
              aria-hidden
              className={cn(
                "size-2 rounded-full",
                b === "notDue" ? "bg-sky-500" : b === "d1_30" ? "bg-amber-500" : "bg-rose-500",
              )}
            />
            {t(`ageing.${b}`)}
          </p>
          <p
            className={cn(
              "mt-1 text-[19px] font-semibold tracking-tight",
              b !== "notDue" && totals[b] > 0n ? "text-rose-700" : "text-brand-900",
            )}
          >
            {formatINR(totals[b])}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function CollectionsBoard({ data }: { data: CollectionsData }) {
  const t = useTranslations("collections");
  const [chasing, setChasing] = useState<{ id: string; number: string | null } | null>(null);
  return (
    <>
      <AgeingTiles totals={data.totals} />

      <Section
        title={t("partiesTitle")}
        icon={ReceiptText}
        testId="collections-parties"
        aside={
          data.can.export ? (
            <a href="/api/collections/export" className={buttonVariants({ variant: "secondary" })}>
              <FileDown aria-hidden /> {t("export")}
            </a>
          ) : undefined
        }
      >
        {!data.parties.length ? (
          <p className="glass-inset text-ink-muted rounded-xl p-4 text-[14px]">{t("allClear")}</p>
        ) : (
          <>
            <div className="hidden lg:block">
              <Table>
                <THead>
                  <tr>
                    <TH>{t("col.payer")}</TH>
                    {AGEING_BUCKETS.map((b) => (
                      <TH key={b} className="text-right">
                        {t(`ageing.${b}`)}
                      </TH>
                    ))}
                    <TH className="text-right">{t("col.total")}</TH>
                    <TH>{t("col.next")}</TH>
                    <TH>
                      <span className="sr-only">{t("statement")}</span>
                    </TH>
                  </tr>
                </THead>
                <TBody>
                  {data.parties.map((p) => (
                    <TR key={p.key}>
                      <TD>
                        <span className="text-ink font-medium">{p.name}</span>
                        <div className="text-ink-muted text-[12px]">
                          {t("invoiceCount", { n: p.invoices })}
                        </div>
                      </TD>
                      {AGEING_BUCKETS.map((b) => (
                        <TD
                          key={b}
                          className={cn(
                            "text-right whitespace-nowrap tabular-nums",
                            b !== "notDue" && p.buckets[b] > 0n ? "text-rose-700" : "text-ink-soft",
                          )}
                        >
                          {p.buckets[b] > 0n ? formatINR(p.buckets[b]) : "—"}
                        </TD>
                      ))}
                      <TD className="text-price text-right font-semibold whitespace-nowrap">
                        {formatINR(p.totalPaise)}
                      </TD>
                      <TD className="whitespace-nowrap">{p.nextOn ? formatDate(p.nextOn) : "—"}</TD>
                      <TD>
                        {p.developerId ? (
                          <a
                            href={`/api/collections/statement/${p.developerId}`}
                            target="_blank"
                            rel="noopener"
                            className="text-brand-800 hover:text-brand-900 focus-visible:ring-brand-600 inline-flex min-h-10 items-center gap-1 rounded-lg text-[13px] font-medium whitespace-nowrap hover:underline focus-visible:ring-2 focus-visible:outline-none"
                            aria-label={t("statementFor", { name: p.name })}
                          >
                            <FileText className="size-4" aria-hidden /> {t("statement")}
                          </a>
                        ) : null}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
            <ul className="grid gap-3 lg:hidden">
              {data.parties.map((p) => (
                <li key={p.key} className="glass-shine rounded-[var(--radius-card)] p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-ink font-semibold">{p.name}</p>
                      <p className="text-ink-muted text-[12px]">
                        {t("invoiceCount", { n: p.invoices })}
                      </p>
                    </div>
                    <span className="text-price text-[17px] font-semibold">
                      {formatINR(p.totalPaise)}
                    </span>
                  </div>
                  {p.overduePaise > 0n ? (
                    <p className="mt-2 text-[13px] text-rose-700">
                      {t("overdueAmount", { amount: formatINR(p.overduePaise) })}
                    </p>
                  ) : null}
                  {p.developerId ? (
                    <a
                      href={`/api/collections/statement/${p.developerId}`}
                      target="_blank"
                      rel="noopener"
                      className="text-brand-800 mt-2 inline-flex min-h-10 items-center gap-1 text-[13px] font-medium"
                      aria-label={t("statementFor", { name: p.name })}
                    >
                      <FileText className="size-4" aria-hidden /> {t("statement")}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>

      <Section title={t("invoicesTitle")} icon={CalendarClock} testId="collections-invoices">
        {!data.invoices.length ? (
          <p className="glass-inset text-ink-muted rounded-xl p-4 text-[14px]">{t("noOpen")}</p>
        ) : (
          <ul className="divide-line glass-inset divide-y rounded-xl">
            {data.invoices.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-start gap-x-4 gap-y-2 p-4"
                data-testid="collections-invoice"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/bookings/invoices/${r.id}`}
                      className="tap-area text-brand-900 font-semibold hover:underline"
                    >
                      {r.number}
                    </Link>
                    <AgeChip bucket={r.bucket} days={r.daysPastDue} />
                    {r.followup?.due ? (
                      <StatusChip tone="amber">{t("followupDue")}</StatusChip>
                    ) : null}
                  </div>
                  <p className="text-ink-soft mt-0.5 text-[13px]">
                    {r.billedName}
                    {r.dueDate ? ` · ${t("dueOn", { date: formatDate(r.dueDate) })}` : ""}
                  </p>
                  {r.followup ? (
                    <p className="text-ink-muted mt-1 line-clamp-2 text-[13px]">
                      {[
                        r.followup.promisedOn
                          ? t("promised", { date: formatDate(r.followup.promisedOn) })
                          : null,
                        r.followup.nextOn
                          ? t("nextOn", { date: formatDate(r.followup.nextOn) })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      {r.followup.promisedOn || r.followup.nextOn ? " — " : ""}
                      {r.followup.note}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-price text-[17px] font-semibold whitespace-nowrap">
                    {formatINRFull(r.balancePaise)}
                  </span>
                  {data.can.manage ? (
                    <Button
                      variant="secondary"

                      onClick={() => setChasing({ id: r.id, number: r.number })}
                      aria-label={t("addFollowupFor", { number: r.number ?? "" })}
                    >
                      <MessageSquarePlus aria-hidden /> {t("addFollowup")}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t("unbilledTitle")} icon={FileText} testId="collections-unbilled">
        <p className="text-ink-soft -mt-1 mb-3 text-[14px]">{t("unbilledBody")}</p>
        {!data.unbilled.bookings.length &&
        !data.unbilled.leases.length &&
        !data.unbilled.resale.length ? (
          <p className="glass-inset text-ink-muted rounded-xl p-4 text-[14px]">{t("allBilled")}</p>
        ) : (
          <ul className="divide-line glass-inset divide-y rounded-xl">
            {data.unbilled.bookings.map((b) => (
              <li key={b.bookingId} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/bookings/${b.bookingId}`}
                    className="tap-area text-brand-900 font-medium hover:underline"
                  >
                    {b.buyerName}
                  </Link>
                  <p className="text-ink-muted text-[13px]">
                    {[b.unit, b.developerName, formatDate(b.bookedOn)].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-price font-semibold">{formatINR(b.leftPaise)}</p>
                  {b.leftPaise !== b.earnedPaise ? (
                    <p className="text-ink-muted text-[12px]">
                      {t("ofEarned", { amount: formatINR(b.earnedPaise) })}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
            {data.unbilled.leases.map((l) => (
              <li
                key={`${l.leaseId}-${l.side}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4"
              >
                <div className="min-w-0 flex-1">
                  <Link
                    href="/inventory?tab=leases"
                    className="tap-area text-brand-900 font-medium hover:underline"
                  >
                    {l.unit || t("lease")}
                  </Link>
                  <p className="text-ink-muted text-[13px]">
                    {t(`leaseSide.${l.side}`)} · {formatDate(l.startOn)}
                  </p>
                </div>
                <p className="text-price font-semibold">{formatINR(l.leftPaise)}</p>
              </li>
            ))}
            {data.unbilled.resale.map((r) => (
              <li
                key={`${r.dealId}-${r.side}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4"
                data-testid="unbilled-resale"
              >
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/inventory/resale/${r.dealId}`}
                    className="tap-area text-brand-900 font-medium hover:underline"
                  >
                    {r.unit || t("resale")}
                  </Link>
                  <p className="text-ink-muted text-[13px]">
                    {t(`resaleSide.${r.side}`)} · {formatDate(r.tokenOn)}
                  </p>
                </div>
                <p className="text-price font-semibold">{formatINR(r.leftPaise)}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title={t("tdsTitle", { fy: data.tds.fy })}
        icon={ReceiptText}
        testId="collections-tds"
      >
        <p className="text-ink-soft -mt-1 mb-3 text-[14px]">
          {t("tdsBody", {
            amount: formatINR(data.tds.tdsThisYearPaise),
            awaiting: formatINR(data.tds.awaitingPaise),
          })}
        </p>
        {!data.tds.awaiting.length ? (
          <p className="glass-inset text-ink-muted rounded-xl p-4 text-[14px]">{t("tdsDone")}</p>
        ) : (
          <ul className="divide-line glass-inset divide-y rounded-xl">
            {data.tds.awaiting.map((a) => (
              <TdsRow key={a.paymentId} a={a} today={data.today} manage={data.can.manage} />
            ))}
          </ul>
        )}
      </Section>

      {chasing ? (
        <FollowupDialog
          invoiceId={chasing.id}
          number={chasing.number}
          today={data.today}
          onOpenChange={(o) => !o && setChasing(null)}
        />
      ) : null}
    </>
  );
}

function TdsRow({
  a,
  today,
  manage,
}: {
  a: CollectionsData["tds"]["awaiting"][number];
  today: string;
  manage: boolean;
}) {
  const t = useTranslations("collections");
  const { run, pending, error } = useRun();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
      <div className="min-w-0 flex-1">
        <Link
          href={`/bookings/invoices/${a.invoiceId}`}
          className="tap-area text-brand-900 font-medium hover:underline"
        >
          {a.number}
        </Link>
        <p className="text-ink-muted text-[13px]">
          {a.billedName} · {t("paidOn", { date: formatDate(a.receivedOn) })}
        </p>
        {error ? <p className="text-[13px] text-rose-700">{error}</p> : null}
      </div>
      <span className="text-ink font-semibold">{formatINRFull(a.tdsPaise)}</span>
      {manage ? (
        <Button
          variant="secondary"

          loading={pending}
          onClick={() =>
            run(() => tdsCertificateAction({ paymentId: a.paymentId, receivedOn: today }))
          }
          aria-label={t("markCertificateFor", { number: a.number ?? "" })}
        >
          {t("markCertificate")}
        </Button>
      ) : null}
    </li>
  );
}

export function FollowupDialog({
  invoiceId,
  number,
  today,
  onOpenChange,
}: {
  invoiceId: string;
  number: string | null;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("collections");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({ note: "", promisedOn: "", nextOn: "" });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("followupTitle", { number: number ?? "" })}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => addFollowupAction({ invoiceId, ...f }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("note")} htmlFor="fu-note" error={fieldErr("note")}>
            <Textarea
              id="fu-note"
              required
              rows={3}
              maxLength={500}
              placeholder={t("notePlaceholder")}
              value={f.note}
              onChange={(e) => setF({ ...f, note: e.target.value })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("promisedOn")} htmlFor="fu-promised" error={fieldErr("promisedOn")}>
              <Input
                id="fu-promised"
                type="date"
                value={f.promisedOn}
                onChange={(e) => setF({ ...f, promisedOn: e.target.value })}
              />
            </Field>
            <Field label={t("nextOnLabel")} htmlFor="fu-next" error={fieldErr("nextOn")}>
              <Input
                id="fu-next"
                type="date"
                min={today}
                value={f.nextOn}
                onChange={(e) => setF({ ...f, nextOn: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-ink-muted text-[13px]">{t("nextOnHint")}</p>
          <Button type="submit" className="w-full" loading={pending}>
            {t("saveFollowup")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Follow-up notes on the invoice page, for invoice staff. */
export function InvoiceFollowups({
  data,
  invoiceId,
  number,
  today,
  open,
}: {
  data: InvoiceFollowupsData;
  invoiceId: string;
  number: string | null;
  today: string;
  open: boolean;
}) {
  const t = useTranslations("collections");
  const [adding, setAdding] = useState(false);
  return (
    <section
      className="glass-shine mt-5 rounded-[var(--radius-card)] p-5"
      data-testid="invoice-followups"
    >
      <h2 className="text-brand-900 mb-3 flex items-center gap-2 text-xl font-semibold tracking-tight">
        <CalendarClock className="text-brand-600 size-5" aria-hidden /> {t("followupsTitle")}
      </h2>
      {data.rows.length ? (
        <ol className="divide-line divide-y">
          {data.rows.map((r) => (
            <li key={r.id} className="py-2.5 text-[14px]">
              <p className="text-ink whitespace-pre-line">{r.note}</p>
              {r.promisedOn || r.nextOn ? (
                <p className="text-ink-soft mt-1 text-[13px]">
                  {[
                    r.promisedOn ? t("promised", { date: formatDate(r.promisedOn) }) : null,
                    r.nextOn ? t("nextOn", { date: formatDate(r.nextOn) }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              ) : null}
              <p className="text-ink-muted mt-0.5 text-[12px]">
                {t("byAt", { name: r.byName ?? "—", at: formatDateTime(r.createdAt) })}
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-ink-muted text-[14px]">{t("noFollowups")}</p>
      )}
      {open && data.can.manage ? (
        <Button variant="secondary" className="mt-4" onClick={() => setAdding(true)}>
          <MessageSquarePlus aria-hidden /> {t("addFollowup")}
        </Button>
      ) : null}
      {adding ? (
        <FollowupDialog
          invoiceId={invoiceId}
          number={number}
          today={today}
          onOpenChange={(o) => !o && setAdding(false)}
        />
      ) : null}
    </section>
  );
}
