"use client";
import {
  ArrowRight,
  BadgeIndianRupee,
  Check,
  CircleCheck,
  FileText,
  Handshake,
  Pencil,
  ReceiptText,
  Tag,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { typedAmount } from "@/components/inventory/dialogs";
import { useRun } from "@/components/leads/lead-panels";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  advanceDealAction,
  cancelDealAction,
  createDealInvoiceAction,
  dealPaperAction,
  makeOfferAction,
  respondOfferAction,
  startDealAction,
  takeCounterAction,
  updateDealAction,
  withdrawOfferAction,
} from "@/server/actions/resale";
import type { OfferRow } from "@/server/domain/resale";
import type {
  LeadOffersData,
  ResaleBoardData,
  ResaleDealData,
  UnitOffersData,
} from "@/server/queries/resale";
import { cn } from "@/lib/cn";
import { formatDate, formatINR } from "@/lib/format";
import {
  belowAsking,
  DEAL_STEPS,
  LIVE_OFFER,
  nextStep,
  onTable,
  TITLE_PAPERS,
  type DealStatus,
  type OfferStatus,
} from "@/lib/resale";

const OFFER_TONE: Record<OfferStatus, ChipTone> = {
  open: "sky",
  countered: "amber",
  accepted: "emerald",
  declined: "rose",
  withdrawn: "neutral",
};
const DEAL_TONE: Record<DealStatus, ChipTone> = {
  token: "amber",
  agreement: "violet",
  registered: "emerald",
  cancelled: "rose",
};

export function OfferStatusChip({ status }: { status: OfferStatus }) {
  const t = useTranslations("resale.offerStatus");
  return <StatusChip tone={OFFER_TONE[status]}>{t(status)}</StatusChip>;
}

export function DealStatusChip({ status }: { status: DealStatus }) {
  const t = useTranslations("resale.dealStatus");
  return <StatusChip tone={DEAL_TONE[status]}>{t(status)}</StatusChip>;
}

/** "92 L · 4% below asking" for an offer. */
function OfferAmount({ o }: { o: OfferRow }) {
  const t = useTranslations("resale");
  const gap = belowAsking(o.askingPaise, o.amountPaise);
  return (
    <span>
      <span className="text-price font-semibold">{formatINR(o.amountPaise)}</span>
      {gap !== null && gap !== 0 ? (
        <span className="text-ink-muted text-[12px]">
          {" · "}
          {gap > 0 ? t("below", { pct: gap }) : t("above", { pct: -gap })}
        </span>
      ) : null}
      {o.status === "countered" && o.counterPaise !== null ? (
        <span className="text-ink-soft block text-[12px]">
          {t("counterLine", { amount: formatINR(o.counterPaise) })}
        </span>
      ) : null}
    </span>
  );
}

// ---- The lead page: the buyer's offers ------------------------------------------------------------

export function LeadOffersCard({
  leadId,
  d,
  today,
}: {
  leadId: string;
  d: LeadOffersData;
  today: string;
}) {
  const t = useTranslations("resale.lead");
  const tr = useTranslations("resale");
  const { run, pending, error } = useRun();
  const [adding, setAdding] = useState(false);
  if (!d.offers.length && !d.flats.length) return null;
  return (
    <Card className="space-y-3 p-5" data-testid="lead-offers">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold">
          <Tag className="text-brand-600 size-4" aria-hidden /> {t("title")}
        </h2>
        {d.flats.length && !d.closed ? (
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
            {t("add")}
          </Button>
        ) : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {d.offers.length ? (
        <ul className="divide-line divide-y">
          {d.offers.map((o) => {
            const deal = d.deals.find((x) => x.id === o.dealId);
            return (
              <li key={o.id} className="space-y-1.5 py-2" data-testid="lead-offer">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      href={`/inventory/units/${o.unitId}`}
                      className="tap-area text-ink focus-visible:ring-brand-600 rounded text-[14px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                    >
                      {o.unit}
                    </Link>
                    <p className="text-[13px]">
                      <OfferAmount o={o} />
                    </p>
                    <p className="text-ink-muted text-[12px]">
                      {t("madeOn", { date: formatDate(o.offeredOn) })}
                      {o.validTill ? ` · ${t("validTill", { date: formatDate(o.validTill) })}` : ""}
                    </p>
                  </div>
                  <OfferStatusChip status={o.status} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {o.status === "countered" ? (
                    <Button
                      size="sm"
                      loading={pending}
                      onClick={() => run(() => takeCounterAction({ offerId: o.id }))}
                    >
                      <Check aria-hidden /> {t("takeCounter")}
                    </Button>
                  ) : null}
                  {(LIVE_OFFER.includes(o.status) || o.status === "accepted") && !o.dealId ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={pending}
                      onClick={() => run(() => withdrawOfferAction({ offerId: o.id }))}
                    >
                      <X aria-hidden /> {t("withdraw")}
                    </Button>
                  ) : null}
                  {deal ? (
                    <Link
                      href={`/inventory/resale/${deal.id}`}
                      className={buttonVariants({ size: "sm", variant: "secondary" })}
                    >
                      <Handshake aria-hidden /> {tr("openDeal")}
                    </Link>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-ink-muted text-[13px]">{t("none")}</p>
      )}
      {adding ? (
        <MakeOfferDialog
          leadId={leadId}
          flats={d.flats}
          today={today}
          onOpenChange={(o) => !o && setAdding(false)}
        />
      ) : null}
    </Card>
  );
}

function MakeOfferDialog({
  leadId,
  flats,
  today,
  onOpenChange,
}: {
  leadId: string;
  flats: LeadOffersData["flats"];
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("resale.form");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    unitId: flats[0]?.id ?? "",
    amount: "",
    validTill: "",
    note: "",
  });
  const flat = flats.find((x) => x.id === f.unitId);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("offerTitle")}>
        <form
          className="space-y-4"
          data-testid="offer-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(
              () => makeOfferAction({ leadId, ...f }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("flat")} htmlFor="offer-flat" error={fieldErr("unitId")}>
            <Select
              id="offer-flat"
              value={f.unitId}
              onChange={(ev) => setF({ ...f, unitId: ev.target.value })}
            >
              {flats.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                  {x.pricePaise !== null ? ` · ${formatINR(x.pricePaise)}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t("amount")}
              htmlFor="offer-amt"
              hint={
                flat?.pricePaise != null
                  ? t("asking", { amount: formatINR(flat.pricePaise) })
                  : undefined
              }
              error={fieldErr("amount")}
            >
              <Input
                id="offer-amt"
                required
                inputMode="decimal"
                placeholder="92 L"
                value={f.amount}
                onChange={(ev) => setF({ ...f, amount: ev.target.value })}
              />
            </Field>
            <Field label={t("validTill")} htmlFor="offer-valid" error={fieldErr("validTill")}>
              <Input
                id="offer-valid"
                type="date"
                min={today}
                value={f.validTill}
                onChange={(ev) => setF({ ...f, validTill: ev.target.value })}
              />
            </Field>
          </div>
          <Field label={t("note")} htmlFor="offer-note" error={fieldErr("note")}>
            <Textarea
              id="offer-note"
              maxLength={500}
              placeholder={t("notePlaceholder")}
              value={f.note}
              onChange={(ev) => setF({ ...f, note: ev.target.value })}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending} disabled={!f.unitId}>
            {t("send")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- The flat's page: offers for the seller -------------------------------------------------------

export function UnitOffersCard({ d, today }: { d: UnitOffersData; today: string }) {
  const t = useTranslations("resale.unit");
  const tr = useTranslations("resale");
  const { run, pending, error } = useRun();
  const [counter, setCounter] = useState<OfferRow | null>(null);
  const [deal, setDeal] = useState<OfferRow | null>(null);
  return (
    <section
      className="glass-shine mb-6 space-y-3 rounded-[var(--radius-card)] p-5"
      data-testid="unit-offers"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
            <Tag className="text-brand-600 size-5" aria-hidden /> {t("title")}
          </h2>
          <p className="text-ink-muted text-[13px]">{t("subtitle")}</p>
        </div>
        {d.deal ? (
          <Link href={`/inventory/resale/${d.deal.id}`} className={buttonVariants({ size: "sm" })}>
            <Handshake aria-hidden /> {tr("openDeal")}
          </Link>
        ) : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {d.offers.length === 0 ? (
        <p className="text-ink-muted glass-inset rounded-xl p-4 text-[14px]">{t("none")}</p>
      ) : (
        <ul className="divide-line divide-y">
          {d.offers.map((o) => (
            <li
              key={o.id}
              className="flex flex-wrap items-start justify-between gap-3 py-3"
              data-testid="unit-offer"
            >
              <div className="min-w-0">
                {o.buyerName ? (
                  <Link
                    href={`/leads/${o.leadId}`}
                    className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded text-[14px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                  >
                    {o.buyerName}
                  </Link>
                ) : (
                  <p className="text-ink-soft text-[14px] font-medium">{t("otherBuyer")}</p>
                )}
                <p className="text-[13px]">
                  <OfferAmount o={o} />
                </p>
                <p className="text-ink-muted text-[12px]">
                  {formatDate(o.offeredOn)}
                  {o.validTill
                    ? ` · ${tr("lead.validTill", { date: formatDate(o.validTill) })}`
                    : ""}
                </p>
                {o.note ? <p className="text-ink-soft mt-1 text-[13px]">{o.note}</p> : null}
              </div>
              <div className="flex flex-col items-end gap-2">
                <OfferStatusChip status={o.status} />
                {d.can.respond && LIVE_OFFER.includes(o.status) ? (
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={pending}
                      onClick={() =>
                        run(() => respondOfferAction({ offerId: o.id, answer: "decline" }))
                      }
                    >
                      {t("decline")}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setCounter(o)}>
                      {t("counter")}
                    </Button>
                    <Button
                      size="sm"
                      loading={pending}
                      disabled={!!d.deal}
                      onClick={() =>
                        run(() => respondOfferAction({ offerId: o.id, answer: "accept" }))
                      }
                    >
                      <Check aria-hidden /> {t("accept")}
                    </Button>
                  </div>
                ) : null}
                {d.can.respond && o.status === "accepted" && !o.dealId && !d.deal ? (
                  <Button size="sm" onClick={() => setDeal(o)}>
                    <Handshake aria-hidden /> {t("startDeal")}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {counter ? <CounterDialog o={counter} onClose={() => setCounter(null)} /> : null}
      {deal ? <StartDealDialog o={deal} today={today} onClose={() => setDeal(null)} /> : null}
    </section>
  );
}

function CounterDialog({ o, onClose }: { o: OfferRow; onClose: () => void }) {
  const t = useTranslations("resale.form");
  const { run, pending, error, fieldErr } = useRun();
  const [counter, setCounter] = useState(typedAmount(o.askingPaise));
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("counterTitle", { amount: formatINR(o.amountPaise) })}>
        <form
          className="space-y-4"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(() => respondOfferAction({ offerId: o.id, answer: "counter", counter }), onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={t("counter")}
            htmlFor="counter-amt"
            hint={t("counterHint")}
            error={fieldErr("counter")}
          >
            <Input
              id="counter-amt"
              required
              inputMode="decimal"
              value={counter}
              onChange={(ev) => setCounter(ev.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("sendCounter")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StartDealDialog({
  o,
  today,
  onClose,
}: {
  o: OfferRow;
  today: string;
  onClose: () => void;
}) {
  const t = useTranslations("resale.form");
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const price = onTable(o);
  // 1% from each side is the usual Ahmedabad resale brokerage; editable.
  const onePct = typedAmount(price / 100n);
  const [f, setF] = useState({
    price: typedAmount(price),
    token: "",
    tokenOn: today,
    agreementOn: "",
    brokerageSeller: onePct,
    brokerageBuyer: onePct,
    notes: "",
  });
  const set = (k: keyof typeof f) => (ev: { target: { value: string } }) =>
    setF({ ...f, [k]: ev.target.value });
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("dealTitle", { unit: o.unit })}>
        <form
          className="space-y-4"
          data-testid="deal-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(async () => {
              const r = await startDealAction({ offerId: o.id, ...f });
              if (r.ok) router.push(`/inventory/resale/${r.data.id}`);
              return r;
            }, onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <p className="text-ink-muted text-[13px]">{t("dealHint")}</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("price")} htmlFor="deal-price" error={fieldErr("price")}>
              <Input id="deal-price" inputMode="decimal" value={f.price} onChange={set("price")} />
            </Field>
            <Field label={t("token")} htmlFor="deal-token" error={fieldErr("token")}>
              <Input
                id="deal-token"
                inputMode="decimal"
                placeholder="2 L"
                value={f.token}
                onChange={set("token")}
              />
            </Field>
            <Field label={t("tokenOn")} htmlFor="deal-token-on" error={fieldErr("tokenOn")}>
              <Input
                id="deal-token-on"
                type="date"
                required
                max={today}
                value={f.tokenOn}
                onChange={set("tokenOn")}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t("brokerageSeller")}
              htmlFor="deal-bs"
              error={fieldErr("brokerageSeller")}
            >
              <Input
                id="deal-bs"
                inputMode="decimal"
                value={f.brokerageSeller}
                onChange={set("brokerageSeller")}
              />
            </Field>
            <Field label={t("brokerageBuyer")} htmlFor="deal-bb" error={fieldErr("brokerageBuyer")}>
              <Input
                id="deal-bb"
                inputMode="decimal"
                value={f.brokerageBuyer}
                onChange={set("brokerageBuyer")}
              />
            </Field>
          </div>
          <Field
            label={t("agreementOn")}
            htmlFor="deal-agr"
            hint={t("agreementHint")}
            error={fieldErr("agreementOn")}
          >
            <Input
              id="deal-agr"
              type="date"
              max={today}
              value={f.agreementOn}
              onChange={set("agreementOn")}
            />
          </Field>
          <Field label={t("notes")} htmlFor="deal-notes" error={fieldErr("notes")}>
            <Textarea id="deal-notes" maxLength={2000} value={f.notes} onChange={set("notes")} />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("startDeal")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Inventory → Resale deals ---------------------------------------------------------------------

export function ResaleBoard({ d }: { d: ResaleBoardData }) {
  const t = useTranslations("resale");
  const tc = useTranslations("resale.col");
  const k = d.kpis;
  const tiles = [
    { label: t("kpi.liveOffers"), value: String(k.liveOffers), icon: Tag },
    { label: t("kpi.running"), value: String(k.running), icon: Handshake },
    { label: t("kpi.runningValue"), value: formatINR(k.runningPaise), icon: BadgeIndianRupee },
    { label: t("kpi.brokerage"), value: formatINR(k.brokeragePaise), icon: ReceiptText },
  ];
  const papers = (n: number) => t("papersDone", { n, total: TITLE_PAPERS.length });
  return (
    <div className="space-y-4" data-testid="resale-board">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((x) => (
          <Card key={x.label}>
            <CardBody className="flex items-start justify-between gap-2 p-4">
              <div>
                <p className="text-ink-muted text-[12px]">{x.label}</p>
                <p className="text-kpi text-brand-900 font-semibold tabular-nums">{x.value}</p>
              </div>
              <x.icon className="text-brand-600 size-5" aria-hidden />
            </CardBody>
          </Card>
        ))}
      </div>
      <section className="rounded-[var(--radius-card)] border border-white/70 bg-white p-5">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("deals")}</h2>
        <p className="text-ink-muted mt-0.5 mb-3 max-w-2xl text-[13px]">{t("dealsHint")}</p>
        {d.deals.length === 0 ? (
          <p className="text-ink-muted glass-inset rounded-xl p-4 text-[14px]">{t("noDeals")}</p>
        ) : (
          <>
            <table className="hidden w-full text-[14px] md:table">
              <thead>
                <tr className="text-ink-muted border-line border-b text-left text-[12px] uppercase">
                  <th className="py-2 pr-3 font-medium">{tc("flat")}</th>
                  <th className="py-2 pr-3 font-medium">{tc("parties")}</th>
                  <th className="py-2 pr-3 font-medium">{tc("price")}</th>
                  <th className="py-2 pr-3 font-medium">{tc("brokerage")}</th>
                  <th className="py-2 pr-3 font-medium">{tc("status")}</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {d.deals.map((r) => (
                  <tr
                    key={r.id}
                    className="border-line border-b last:border-0"
                    data-testid="deal-row"
                  >
                    <td className="py-3 pr-3">
                      <p className="text-brand-900 font-medium">{r.unit}</p>
                      <p className="text-ink-muted text-[12px]">
                        {papers(Object.keys(r.papers).length)}
                      </p>
                    </td>
                    <td className="py-3 pr-3 text-[13px]">
                      <p className="text-ink">{t("sellerLine", { name: r.sellerName })}</p>
                      <p className="text-ink-soft">
                        {t("buyerLine", { name: r.buyerName ?? t("unit.otherBuyer") })}
                      </p>
                    </td>
                    <td className="py-3 pr-3">
                      <p className="text-price font-semibold">{formatINR(r.pricePaise)}</p>
                      <p className="text-ink-muted text-[12px]">
                        {t("tokenLine", {
                          amount: formatINR(r.tokenPaise),
                          date: formatDate(r.tokenOn),
                        })}
                      </p>
                    </td>
                    <td className="text-ink-soft py-3 pr-3 text-[13px] tabular-nums">
                      {formatINR(r.brokerageSellerPaise + r.brokerageBuyerPaise)}
                    </td>
                    <td className="py-3 pr-3">
                      <DealStatusChip status={r.status} />
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        href={`/inventory/resale/${r.id}`}
                        className={buttonVariants({ size: "sm", variant: "ghost" })}
                        aria-label={`${t("openDeal")} ${r.unit}`}
                      >
                        <ArrowRight aria-hidden />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="space-y-2 md:hidden">
              {d.deals.map((r) => (
                <li key={r.id}>
                  <Link
                    href={`/inventory/resale/${r.id}`}
                    className="glass-inset focus-visible:ring-brand-600 block rounded-xl p-3 focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-brand-900 text-[14px] font-medium">{r.unit}</p>
                      <DealStatusChip status={r.status} />
                    </div>
                    <p className="text-price font-semibold">{formatINR(r.pricePaise)}</p>
                    <p className="text-ink-muted text-[12px]">
                      {r.sellerName} → {r.buyerName ?? t("unit.otherBuyer")}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="rounded-[var(--radius-card)] border border-white/70 bg-white p-5">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("offers")}</h2>
        <p className="text-ink-muted mt-0.5 mb-3 max-w-2xl text-[13px]">{t("offersHint")}</p>
        {d.offers.length === 0 ? (
          <p className="text-ink-muted glass-inset rounded-xl p-4 text-[14px]">{t("noOffers")}</p>
        ) : (
          <ul className="divide-line divide-y">
            {d.offers.map((o) => (
              <li key={o.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <Link
                    href={`/inventory/units/${o.unitId}`}
                    className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded text-[14px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                  >
                    {o.unit}
                  </Link>
                  <p className="text-ink-soft text-[12px]">
                    {o.buyerName ?? t("unit.otherBuyer")} · {formatDate(o.offeredOn)}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[13px]">
                  <OfferAmount o={o} />
                  <OfferStatusChip status={o.status} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---- One deal -------------------------------------------------------------------------------------

export function ResaleDealView({ d, today }: { d: ResaleDealData; today: string }) {
  const t = useTranslations("resale.deal");
  const tr = useTranslations("resale");
  const tp = useTranslations("resale.papers");
  const ts = useTranslations("resale.dealStatus");
  const ti = useTranslations("bookings.invoiceStatus");
  const router = useRouter();
  const { run, pending, error } = useRun();
  const [dialog, setDialog] = useState<"edit" | "advance" | "cancel" | null>(null);
  const r = d.deal;
  const next = r.status === "cancelled" ? null : nextStep(r.status);
  const stepAt = (s: (typeof DEAL_STEPS)[number]) =>
    s === "token" ? r.tokenOn : s === "agreement" ? r.agreementOn : r.registrationOn;
  const reached = (s: (typeof DEAL_STEPS)[number]) =>
    r.status !== "cancelled" && DEAL_STEPS.indexOf(s) <= DEAL_STEPS.indexOf(r.status);
  const done = Object.keys(r.papers).length;
  return (
    <div className="space-y-5" data-testid="deal-view">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <section className="glass-shine rounded-[var(--radius-card)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-price text-[22px] font-semibold">{formatINR(r.pricePaise)}</p>
            <p className="text-ink-soft text-[13px]">
              {r.askingPaise !== null ? t("asked", { amount: formatINR(r.askingPaise) }) : null}
              {r.agentName ? ` · ${t("agent", { name: r.agentName })}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DealStatusChip status={r.status} />
            {d.can.manage ? (
              <Button size="sm" variant="ghost" onClick={() => setDialog("edit")}>
                <Pencil aria-hidden /> {t("edit")}
              </Button>
            ) : null}
          </div>
        </div>
        <ol className="mt-5 grid gap-2 sm:grid-cols-3" aria-label={t("steps")}>
          {DEAL_STEPS.map((s) => (
            <li
              key={s}
              className={cn(
                "rounded-xl border p-3",
                reached(s) ? "border-brand-200 bg-brand-50" : "border-line glass-inset",
              )}
              data-testid={`deal-step-${s}`}
            >
              <p className="flex items-center gap-1.5 text-[13px] font-semibold">
                {reached(s) ? (
                  <CircleCheck className="text-brand-600 size-4" aria-hidden />
                ) : (
                  <span className="border-line size-4 rounded-full border" aria-hidden />
                )}
                <span className={reached(s) ? "text-brand-900" : "text-ink-soft"}>{ts(s)}</span>
              </p>
              <p className="text-ink-muted mt-0.5 text-[12px]">
                {stepAt(s) ? formatDate(stepAt(s)!) : t("notYet")}
              </p>
            </li>
          ))}
        </ol>
        {r.status === "cancelled" ? (
          <Alert className="mt-4">
            {t("cancelledLine", {
              date: r.cancelledOn ? formatDate(r.cancelledOn) : "—",
              reason: r.cancelReason ?? "—",
            })}
          </Alert>
        ) : null}
        {d.can.manage ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {next ? (
              <Button onClick={() => setDialog("advance")} data-testid="deal-advance">
                <ArrowRight aria-hidden /> {t(`to.${next}`)}
              </Button>
            ) : null}
            {r.status !== "registered" ? (
              <Button variant="ghost" onClick={() => setDialog("cancel")}>
                <X aria-hidden /> {t("cancel")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-brand-900 text-[15px] font-semibold">{t("parties")}</h2>
          <dl className="mt-2 space-y-2 text-[14px]">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">{t("seller")}</dt>
              <dd className="text-right">
                <Link
                  href={`/inventory/owners/${r.ownerId}`}
                  className="tap-area text-brand-900 font-medium hover:underline"
                >
                  {r.sellerName}
                </Link>
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">{t("buyer")}</dt>
              <dd className="text-right">
                {r.buyerName ? (
                  <Link
                    href={`/leads/${r.leadId}`}
                    className="tap-area text-brand-900 font-medium hover:underline"
                  >
                    {r.buyerName}
                  </Link>
                ) : (
                  <span className="text-ink-soft">{tr("unit.otherBuyer")}</span>
                )}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">{t("token")}</dt>
              <dd className="text-right tabular-nums">
                {formatINR(r.tokenPaise)} · {formatDate(r.tokenOn)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">{t("flat")}</dt>
              <dd className="text-right">
                <Link
                  href={`/inventory/units/${r.unitId}`}
                  className="tap-area text-brand-900 font-medium hover:underline"
                >
                  {r.unit}
                </Link>
              </dd>
            </div>
          </dl>
          {r.notes ? (
            <p className="text-ink-soft glass-inset mt-3 rounded-xl p-3 text-[13px] whitespace-pre-line">
              {r.notes}
            </p>
          ) : null}
        </Card>

        <Card className="p-5" data-testid="deal-papers">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold">
              <FileText className="text-brand-600 size-4" aria-hidden /> {t("papers")}
            </h2>
            <span className="text-ink-muted text-[12px]">
              {tr("papersDone", { n: done, total: TITLE_PAPERS.length })}
            </span>
          </div>
          <p className="text-ink-muted mt-0.5 text-[12px]">{t("papersHint")}</p>
          <ul className="mt-2 space-y-1">
            {TITLE_PAPERS.map((p) => {
              const on = r.papers[p];
              return (
                <li key={p}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={!!on}
                    disabled={!d.can.manage || pending}
                    onClick={() =>
                      run(() =>
                        dealPaperAction({ dealId: r.id, paper: p, doneOn: on ? null : today }),
                      )
                    }
                    className="focus-visible:ring-brand-600 hover:bg-brand-50 flex min-h-10 w-full items-center justify-between gap-3 rounded-xl px-2 text-left text-[14px] focus-visible:ring-2 focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={cn(
                          "flex size-5 items-center justify-center rounded-md border",
                          on ? "bg-brand-900 border-brand-900 text-white" : "border-line bg-white",
                        )}
                        aria-hidden
                      >
                        {on ? <Check className="size-3.5" /> : null}
                      </span>
                      <span className={on ? "text-ink" : "text-ink-soft"}>{tp(p)}</span>
                    </span>
                    {on ? (
                      <span className="text-ink-muted text-[12px]">{formatDate(on)}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      <Card className="p-5" data-testid="deal-brokerage">
        <h2 className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold">
          <ReceiptText className="text-brand-600 size-4" aria-hidden /> {t("brokerage")}
        </h2>
        <p className="text-ink-muted mt-0.5 text-[12px]">{t("brokerageHint")}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(["seller", "buyer"] as const).map((side) => {
            const agreed = side === "seller" ? r.brokerageSellerPaise : r.brokerageBuyerPaise;
            const left = d.leftPaise[side];
            return (
              <div key={side} className="glass-inset rounded-xl p-4">
                <p className="text-ink-muted text-[12px]">{t(`side.${side}`)}</p>
                <p className="text-kpi text-brand-900 font-semibold tabular-nums">
                  {formatINR(agreed)}
                </p>
                <p className="text-ink-soft text-[12px]">
                  {left > 0n
                    ? t("left", { amount: formatINR(left) })
                    : agreed > 0n
                      ? t("billed")
                      : t("noneAgreed")}
                </p>
                {d.can.invoice && left > 0n ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-2"
                    loading={pending}
                    data-testid={`invoice-${side}`}
                    onClick={() =>
                      run(async () => {
                        const res = await createDealInvoiceAction({ dealId: r.id, side });
                        if (res.ok) router.push(`/bookings/invoices/${res.data.id}`);
                        return res;
                      })
                    }
                  >
                    <ReceiptText aria-hidden /> {t("invoice")}
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
        {d.invoices.length ? (
          <ul className="divide-line mt-3 divide-y text-[13px]">
            {d.invoices.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2 py-2">
                <Link
                  href={`/bookings/invoices/${i.id}`}
                  className="tap-area text-brand-900 font-medium hover:underline"
                >
                  {i.number ?? t("draft")} · {i.side ? t(`side.${i.side}`) : ""}
                </Link>
                <span className="text-ink-soft tabular-nums">
                  {formatINR(i.totalPaise)} · {ti(i.status)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      {dialog === "edit" ? (
        <EditDealDialog d={d} today={today} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "advance" && next ? (
        <AdvanceDialog dealId={r.id} to={next} today={today} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "cancel" ? <CancelDialog dealId={r.id} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function AdvanceDialog({
  dealId,
  to,
  today,
  onClose,
}: {
  dealId: string;
  to: DealStatus;
  today: string;
  onClose: () => void;
}) {
  const t = useTranslations("resale.deal");
  const { run, pending, error, fieldErr } = useRun();
  const [on, setOn] = useState(today);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t(`to.${to}`)}>
        <form
          className="space-y-4"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(() => advanceDealAction({ dealId, on }), onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <p className="text-ink-muted text-[13px]">{t(`toHint.${to}`)}</p>
          <Field label={t("onDay")} htmlFor="adv-on" error={fieldErr("on")}>
            <Input
              id="adv-on"
              type="date"
              required
              max={today}
              value={on}
              onChange={(ev) => setOn(ev.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ dealId, onClose }: { dealId: string; onClose: () => void }) {
  const t = useTranslations("resale.deal");
  const { run, pending, error, fieldErr } = useRun();
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("cancelTitle")}>
        <form
          className="space-y-4"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(() => cancelDealAction({ dealId, reason }), onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <p className="text-ink-muted text-[13px]">{t("cancelHint")}</p>
          <Field label={t("reason")} htmlFor="cancel-reason" error={fieldErr("reason")}>
            <Input
              id="cancel-reason"
              required
              maxLength={200}
              placeholder={t("reasonPlaceholder")}
              value={reason}
              onChange={(ev) => setReason(ev.target.value)}
            />
          </Field>
          <Button type="submit" variant="danger" className="w-full" loading={pending}>
            {t("cancelConfirm")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditDealDialog({
  d,
  today,
  onClose,
}: {
  d: ResaleDealData;
  today: string;
  onClose: () => void;
}) {
  const t = useTranslations("resale.form");
  const td = useTranslations("resale.deal");
  const { run, pending, error, fieldErr } = useRun();
  const r = d.deal;
  const [f, setF] = useState({
    price: typedAmount(r.pricePaise),
    token: typedAmount(r.tokenPaise),
    tokenOn: r.tokenOn,
    agreementOn: r.agreementOn ?? "",
    registrationOn: r.registrationOn ?? "",
    brokerageSeller: typedAmount(r.brokerageSellerPaise),
    brokerageBuyer: typedAmount(r.brokerageBuyerPaise),
    notes: r.notes ?? "",
  });
  const set = (k: keyof typeof f) => (ev: { target: { value: string } }) =>
    setF({ ...f, [k]: ev.target.value });
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={td("edit")}>
        <form
          className="space-y-4"
          data-testid="deal-edit"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(() => updateDealAction({ dealId: r.id, ...f }), onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("price")} htmlFor="ed-price" error={fieldErr("price")}>
              <Input
                id="ed-price"
                required
                inputMode="decimal"
                value={f.price}
                onChange={set("price")}
              />
            </Field>
            <Field label={t("token")} htmlFor="ed-token" error={fieldErr("token")}>
              <Input id="ed-token" inputMode="decimal" value={f.token} onChange={set("token")} />
            </Field>
            <Field label={t("tokenOn")} htmlFor="ed-token-on" error={fieldErr("tokenOn")}>
              <Input
                id="ed-token-on"
                type="date"
                required
                max={today}
                value={f.tokenOn}
                onChange={set("tokenOn")}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t("agreementOn")}
              htmlFor="ed-agr"
              hint={t("plannedHint")}
              error={fieldErr("agreementOn")}
            >
              <Input id="ed-agr" type="date" value={f.agreementOn} onChange={set("agreementOn")} />
            </Field>
            <Field
              label={t("registrationOn")}
              htmlFor="ed-reg"
              hint={t("plannedHint")}
              error={fieldErr("registrationOn")}
            >
              <Input
                id="ed-reg"
                type="date"
                value={f.registrationOn}
                onChange={set("registrationOn")}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("brokerageSeller")} htmlFor="ed-bs" error={fieldErr("brokerageSeller")}>
              <Input
                id="ed-bs"
                inputMode="decimal"
                value={f.brokerageSeller}
                onChange={set("brokerageSeller")}
              />
            </Field>
            <Field label={t("brokerageBuyer")} htmlFor="ed-bb" error={fieldErr("brokerageBuyer")}>
              <Input
                id="ed-bb"
                inputMode="decimal"
                value={f.brokerageBuyer}
                onChange={set("brokerageBuyer")}
              />
            </Field>
          </div>
          <Field label={t("notes")} htmlFor="ed-notes" error={fieldErr("notes")}>
            <Textarea id="ed-notes" maxLength={2000} value={f.notes} onChange={set("notes")} />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {td("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The /design page sample: offer and deal chips, the stepper and part of the papers checklist. */
export function ResaleSample() {
  const ts = useTranslations("resale.dealStatus");
  const tp = useTranslations("resale.papers");
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {(["open", "countered", "accepted", "declined", "withdrawn"] as const).map((s) => (
            <OfferStatusChip key={s} status={s} />
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {(["token", "agreement", "registered", "cancelled"] as const).map((s) => (
            <DealStatusChip key={s} status={s} />
          ))}
        </div>
        <ol className="grid gap-2 sm:grid-cols-3">
          {DEAL_STEPS.map((s, i) => (
            <li
              key={s}
              className={cn(
                "rounded-xl border p-3 text-[13px] font-semibold",
                i < 2
                  ? "border-brand-200 bg-brand-50 text-brand-900"
                  : "border-line glass-inset text-ink-soft",
              )}
            >
              {ts(s)}
            </li>
          ))}
        </ol>
      </div>
      <ul className="glass-shine space-y-1 rounded-[var(--radius-card)] p-4">
        {TITLE_PAPERS.slice(0, 4).map((p, i) => (
          <li key={p} className="flex min-h-10 items-center gap-2 text-[14px]">
            <span
              className={cn(
                "flex size-5 items-center justify-center rounded-md border",
                i < 2 ? "bg-brand-900 border-brand-900 text-white" : "border-line bg-white",
              )}
              aria-hidden
            >
              {i < 2 ? <Check className="size-3.5" /> : null}
            </span>
            {tp(p)}
          </li>
        ))}
      </ul>
    </div>
  );
}
