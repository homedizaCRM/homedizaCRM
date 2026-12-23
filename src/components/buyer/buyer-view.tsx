import { Building2, CalendarDays, Download, FileText, Receipt, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { Card, CardBody } from "@/components/ui/card";
import { BuyerPapers } from "@/components/papers/papers";
import { BuyerPossessionCard } from "./buyer-possession";
import { BuyerConstructionCard } from "./buyer-construction";
import { formatArea, formatDate, formatINRFull } from "@/lib/format";
import type { BuyerPayment, BuyerPortalView } from "@/server/domain/buyer-portal";

type PayState = "paid" | "part" | "due" | "overdue";

export function paymentState(p: BuyerPayment, today: string): PayState {
  const amount = BigInt(p.amountPaise);
  const got = BigInt(p.receivedPaise);
  if (got >= amount) return "paid";
  if (p.dueOn && p.dueOn < today) return "overdue";
  return got > 0n ? "part" : "due";
}

const TONE: Record<PayState, ChipTone> = {
  paid: "emerald",
  part: "amber",
  due: "sky",
  overdue: "rose",
};

export function PaymentStateChip({ state }: { state: PayState }) {
  const t = useTranslations("buyer.page.status");
  return <StatusChip tone={TONE[state]}>{t(state)}</StatusChip>;
}

const fileHref = (token: string, id: string, download = false) =>
  `/b/${token}/file/${id}${download ? "?download=1" : ""}`;

/** The buyer's own page: read-only, no commission, notes or staff-only details. */
export function BuyerPortalBody({
  token,
  view,
  today,
}: {
  token: string;
  view: BuyerPortalView;
  today: string;
}) {
  const t = useTranslations("buyer.page");
  const tr = useTranslations("buyer.reminders");
  const tb = useTranslations("bookings");
  const tc = useTranslations("construction.buyer");
  const u = view.unit;
  const flat = [u.towerName, u.unitNumber].filter(Boolean).join(" · ");
  const facts: [string, React.ReactNode][] = [
    [t("stage"), tb(`stage.${view.stage}`)],
    [t("bookedOn"), formatDate(view.bookedOn)],
    [t("agreementOn"), view.agreementOn ? formatDate(view.agreementOn) : "—"],
    [t("possessionOn"), view.possessionOn ? formatDate(view.possessionOn) : "—"],
    [
      t("value"),
      <span key="v" className="text-price font-semibold">
        {formatINRFull(BigInt(view.agreementValuePaise))}
      </span>,
    ],
  ];
  if (view.loanBank || view.loanStatus)
    facts.push([
      t("loan"),
      [view.loanBank, view.loanStatus ? tb(`loanStatus.${view.loanStatus}`) : null]
        .filter(Boolean)
        .join(" · "),
    ]);
  if (view.agentName) facts.push([t("rm"), view.agentName]);
  const tot = view.totals;
  return (
    <div className="space-y-5">
      <Card>
        <CardBody className="space-y-4">
          <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
            <Building2 className="text-brand-600 size-5" aria-hidden /> {t("flat")}
          </h2>
          <div>
            <p className="text-ink text-[18px] font-semibold">
              {u.projectName ?? "—"}
              {flat ? ` · ${flat}` : ""}
            </p>
            <p className="text-ink-soft text-[14px]">
              {[
                u.floor !== null ? t("floor", { n: u.floor }) : null,
                u.bhk ? t("bhk", { n: u.bhk }) : null,
                u.carpetSqft ? t("carpet", { area: formatArea(u.carpetSqft) }) : null,
                u.superSqft ? t("super", { area: formatArea(u.superSqft) }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <p className="text-ink-muted text-[13px]">
              {[u.locality, u.city].filter(Boolean).join(", ")}
              {u.reraNumber ? ` · ${t("rera", { n: u.reraNumber })}` : ""}
            </p>
          </div>
          <dl className="divide-line divide-y">
            {facts.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[minmax(0,10rem)_1fr] gap-3 py-2 text-[14px]">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </CardBody>
      </Card>

      <BuyerPapers token={token} papers={view.papers} />

      {view.stage !== "tentative" ? (
        <BuyerPossessionCard token={token} p={view.possession} />
      ) : null}

      {view.construction ? (
        <BuyerConstructionCard token={token} c={view.construction} today={today} />
      ) : null}

      <Card data-testid="buyer-payments">
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
              <CalendarDays className="text-brand-600 size-5" aria-hidden /> {t("payments")}
            </h2>
            {view.payments.length ? (
              <a
                href={`/b/${token}/statement`}
                target="_blank"
                rel="noopener"
                className="text-brand-800 hover:text-brand-900 focus-visible:ring-brand-600 inline-flex min-h-10 items-center gap-1.5 rounded-xl text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                <Download className="size-4" aria-hidden /> {tr("buyerStatement")}
              </a>
            ) : null}
          </div>
          {view.payments.length === 0 ? (
            <p className="text-ink-muted text-[14px]">{t("noPayments")}</p>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(
                  [
                    ["total", tot.duePaise],
                    ["paid", tot.receivedPaise],
                    ["pending", tot.pendingPaise],
                    ["overdue", tot.overduePaise],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="glass-inset rounded-2xl p-3">
                    <dt className="text-ink-muted text-[12px]">{t(k)}</dt>
                    <dd
                      className={
                        k === "overdue" && v !== "0"
                          ? "text-[22px] font-semibold text-rose-700"
                          : "text-price text-[22px] font-semibold"
                      }
                    >
                      {formatINRFull(BigInt(v))}
                    </dd>
                  </div>
                ))}
              </dl>
              <ul className="divide-line divide-y">
                {view.payments.map((p) => {
                  const s = paymentState(p, today);
                  return (
                    <li
                      key={p.id}
                      className="flex flex-wrap items-start justify-between gap-2 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-ink text-[15px] font-medium">{p.label}</p>
                        <p className="text-ink-muted text-[12px]">
                          {!p.dueOn && p.stageName && s !== "paid"
                            ? tc("waits", { stage: p.stageName })
                            : s === "paid" && p.receivedOn
                              ? t("receivedOn", { date: formatDate(p.receivedOn) })
                              : p.dueOn
                                ? t("due", { date: formatDate(p.dueOn) })
                                : t("noDate")}
                          {s === "part"
                            ? ` · ${t("partPaid", {
                                paid: formatINRFull(BigInt(p.receivedPaise)),
                                amount: formatINRFull(BigInt(p.amountPaise)),
                              })}`
                            : ""}
                        </p>
                        {p.receipts.length ? (
                          <ul className="mt-1 flex flex-wrap gap-2">
                            {p.receipts.map((r) => (
                              <li key={r.id}>
                                <a
                                  href={fileHref(token, r.id)}
                                  target="_blank"
                                  rel="noopener"
                                  aria-label={t("receiptOf", { label: p.label })}
                                  className="text-brand-800 hover:text-brand-900 focus-visible:ring-brand-600 inline-flex min-h-10 items-center gap-1 rounded-xl text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                                >
                                  <Receipt className="size-4" aria-hidden /> {t("receipt")}
                                </a>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-price text-[15px] font-semibold">
                          {formatINRFull(BigInt(p.amountPaise))}
                        </span>
                        <PaymentStateChip state={s} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardBody className="space-y-3">
          <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
            <FileText className="text-brand-600 size-5" aria-hidden /> {t("documents")}
          </h2>
          {view.documents.length === 0 ? (
            <p className="text-ink-muted text-[14px]">{t("noDocuments")}</p>
          ) : (
            <ul className="divide-line divide-y">
              {view.documents.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                  <a
                    href={fileHref(token, d.id)}
                    target="_blank"
                    rel="noopener"
                    className="text-brand-900 flex min-w-0 items-center gap-2 font-medium hover:underline"
                  >
                    <FileText className="text-brand-700 size-5 shrink-0" aria-hidden />
                    <span className="truncate">{d.name}</span>
                  </a>
                  <a
                    href={fileHref(token, d.id, true)}
                    aria-label={`${t("download")} ${d.name}`}
                    className="text-ink-soft hover:text-brand-900 focus-visible:ring-brand-600 inline-flex size-10 shrink-0 items-center justify-center rounded-xl focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <Download className="size-4" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {view.agentName ? (
        <p className="text-ink-muted flex items-center gap-2 text-[13px]">
          <UserRound className="size-4" aria-hidden />
          {t("footer", { firm: view.firmName })}
        </p>
      ) : null}
    </div>
  );
}
