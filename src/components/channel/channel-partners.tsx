"use client";
import {
  BadgeCheck,
  CalendarPlus,
  Handshake,
  IndianRupee,
  MapPinned,
  Pencil,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { EmptyState, KpiCard, SectionTitle } from "@/components/crm/blocks";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { PROTECTION_DAYS, type PayoutStatus, type RegistrationState } from "@/lib/channel-partners";
import { formatDate, formatINR, istDateKey } from "@/lib/format";
import { formatBps } from "@/lib/pricing";
import {
  extendRegistrationAction,
  markPayoutPaidAction,
  releaseRegistrationAction,
  saveChannelProfileAction,
  saveChannelSettingsAction,
  setPayoutRateAction,
} from "@/server/actions/channel-partners";
import type {
  ChannelPartnerList,
  ChannelPayoutList,
  LeadRegistration,
  PartnerHome,
} from "@/server/queries/channel-partners";

// ---- Chips ----------------------------------------------------------------------------------------

const STATE_TONE: Record<RegistrationState, ChipTone> = {
  protected: "sky",
  booked: "emerald",
  expired: "neutral",
  released: "rose",
  lost: "neutral",
};
const PAYOUT_TONE: Record<PayoutStatus, ChipTone> = {
  due: "amber",
  paid: "emerald",
  cancelled: "rose",
};

export function RegistrationChip({ state }: { state: RegistrationState }) {
  const t = useTranslations("channel.state");
  return <StatusChip tone={STATE_TONE[state]}>{t(state)}</StatusChip>;
}

export function PayoutStatusChip({ status }: { status: PayoutStatus }) {
  const t = useTranslations("channel.payoutStatus");
  return <StatusChip tone={PAYOUT_TONE[status]}>{t(status)}</StatusChip>;
}

function ProtectionText({
  b,
}: {
  b: { state: RegistrationState; protectedUntil: Date; releaseReason: string | null };
}) {
  const t = useTranslations("channel.home");
  if (b.state === "released" && b.releaseReason)
    return <>{t("releasedWhy", { reason: b.releaseReason })}</>;
  if (b.state === "protected") return <>{t("until", { date: formatDate(b.protectedUntil) })}</>;
  if (b.state === "expired") return <>{t("ended", { date: formatDate(b.protectedUntil) })}</>;
  return null;
}

// ---- The partner's home ----------------------------------------------------------------------------

export function PartnerHomeView({ home }: { home: PartnerHome }) {
  const t = useTranslations("channel.home");
  return (
    <div className="space-y-8">
      <section aria-label={t("kpiTitle")} className="space-y-3">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard label={t("kpi.registered")} value={home.kpi.registered} icon={Users} />
          <KpiCard label={t("kpi.protected")} value={home.kpi.protectedNow} icon={ShieldCheck} />
          <KpiCard label={t("kpi.visited")} value={home.kpi.visited} icon={MapPinned} />
          <KpiCard label={t("kpi.booked")} value={home.kpi.booked} icon={Handshake} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <KpiCard label={t("due")} value={formatINR(home.kpi.duePaise)} icon={Wallet} />
          <KpiCard label={t("paid")} value={formatINR(home.kpi.paidPaise)} icon={IndianRupee} />
        </div>
        <p className="text-ink-soft text-[13px]">
          {t("terms", { rate: formatBps(home.profile.payoutBps), days: home.protectionDays })}
        </p>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <SectionTitle>{t("buyersTitle")}</SectionTitle>
          <Button asChild>
            <Link href="/leads/new">
              <UserPlus aria-hidden /> {t("register")}
            </Link>
          </Button>
        </div>
        {!home.buyers.length ? (
          <EmptyState icon={Users} title={t("buyersEmptyTitle")} body={t("buyersEmptyBody")} />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <THead>
                  <tr>
                    <TH>{t("col.buyer")}</TH>
                    <TH>{t("col.project")}</TH>
                    <TH>{t("col.stage")}</TH>
                    <TH>{t("col.visit")}</TH>
                    <TH>{t("col.protection")}</TH>
                  </tr>
                </THead>
                <TBody>
                  {home.buyers.map((b) => (
                    <TR key={b.id} data-testid="partner-buyer">
                      <TD>
                        <Link
                          href={`/leads/${b.leadId}`}
                          className="tap-area text-brand-900 font-medium hover:underline"
                        >
                          {b.buyer}
                        </Link>
                        <p className="text-ink-muted text-[12px]">
                          {t("registeredOn", { date: formatDate(b.registeredAt) })}
                        </p>
                      </TD>
                      <TD>{b.project ?? "—"}</TD>
                      <TD>{b.stage}</TD>
                      <TD>{b.visited ? t("visitDone") : t("visitNot")}</TD>
                      <TD>
                        <RegistrationChip state={b.state} />
                        <p className="text-ink-muted mt-1 text-[12px]">
                          <ProtectionText b={b} />
                        </p>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
            <ul className="grid gap-3 md:hidden">
              {home.buyers.map((b) => (
                <li
                  key={b.id}
                  className="glass-shine rounded-[var(--radius-card)] p-4"
                  data-testid="partner-buyer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/leads/${b.leadId}`}
                      className="tap-area text-brand-900 text-[15px] font-semibold hover:underline"
                    >
                      {b.buyer}
                    </Link>
                    <RegistrationChip state={b.state} />
                  </div>
                  <p className="text-ink-soft mt-1 text-[13px]">
                    {[b.project, b.stage].filter(Boolean).join(" · ")}
                  </p>
                  <p className="text-ink-muted mt-1 text-[12px]">
                    {t("col.visit")}: {b.visited ? t("visitDone") : t("visitNot")}
                    {b.state === "booked" || b.state === "lost" ? null : (
                      <>
                        {" · "}
                        <ProtectionText b={b} />
                      </>
                    )}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section>
        <SectionTitle className="mb-3">{t("payoutsTitle")}</SectionTitle>
        {!home.payouts.length ? (
          <p className="text-ink-muted text-[13px]">{t("payoutsEmpty")}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {home.payouts.map((p) => (
              <li
                key={p.id}
                className="glass-shine rounded-[var(--radius-card)] p-4"
                data-testid="partner-payout"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-ink text-[15px] font-semibold">{p.buyer}</p>
                  <PayoutStatusChip status={p.status} />
                </div>
                <p className="text-ink-soft mt-1 text-[13px]">
                  {t("payoutLine", {
                    project: p.projectName ?? "—",
                    unit: p.unitNumber ?? t("anyFlat"),
                    date: formatDate(p.bookedOn),
                  })}
                </p>
                <p className="text-price mt-2 text-[22px] font-semibold">
                  {formatINR(p.amountPaise)}{" "}
                  <span className="text-ink-muted text-[12px] font-normal">
                    {formatBps(p.payoutBps)}
                  </span>
                </p>
                {p.status === "paid" && p.paidOn ? (
                  <p className="text-ink-muted text-[12px]">
                    {t("paidOn", { date: formatDate(p.paidOn) })}
                    {p.reference ? ` · ${t("ref", { ref: p.reference })}` : ""}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---- Settings → Channel partners ---------------------------------------------------------------------

type PartnerRow = ChannelPartnerList["partners"][number];

export function ChannelPartnerSettings({ data }: { data: ChannelPartnerList }) {
  const t = useTranslations("channel.settings");
  const tc = useTranslations("channel");
  const { run, pending, error } = useRun();
  const [days, setDays] = useState(String(data.protectionDays));
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState<PartnerRow | null>(null);
  return (
    <div className="space-y-6">
      <Card>
        <CardBody className="space-y-4">
          <p className="text-ink-soft text-[14px]">{t("intro")}</p>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setSaved(false);
              run(
                () => saveChannelSettingsAction({ protectionDays: Number(days) }),
                () => setSaved(true),
              );
            }}
          >
            <Field label={t("protection")} htmlFor="cp-days" hint={t("protectionHint")}>
              <Select id="cp-days" value={days} onChange={(e) => setDays(e.target.value)}>
                {PROTECTION_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {t("dayOption", { n: d })}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" disabled={pending}>
              {tc("save")}
            </Button>
          </form>
          {error ? <Alert tone="error">{error}</Alert> : null}
          {saved ? <Alert tone="success">{t("saved")}</Alert> : null}
        </CardBody>
      </Card>

      {!data.partners.length ? (
        <EmptyState icon={Users} title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <THead>
                <tr>
                  <TH>{t("col.partner")}</TH>
                  <TH>{t("col.rera")}</TH>
                  <TH className="text-right">{t("col.rate")}</TH>
                  <TH className="text-right">{t("col.registered")}</TH>
                  <TH className="text-right">{t("col.protected")}</TH>
                  <TH className="text-right">{t("col.booked")}</TH>
                  <TH className="text-right">{t("col.due")}</TH>
                  <TH>
                    <span className="sr-only">{t("edit")}</span>
                  </TH>
                </tr>
              </THead>
              <TBody>
                {data.partners.map((p) => (
                  <TR key={p.userId} data-testid="channel-partner">
                    <TD>
                      <p className="text-ink font-medium">{p.firmName ?? p.name}</p>
                      <p className="text-ink-muted text-[12px]">
                        {!p.firmName ? t("notSetUp") : p.firmName !== p.name ? p.name : ""}
                        {p.active ? "" : ` · ${t("removed")}`}
                      </p>
                    </TD>
                    <TD>{p.reraNumber ?? "—"}</TD>
                    <TD className="text-right">{formatBps(p.payoutBps)}</TD>
                    <TD className="text-right">{p.registered}</TD>
                    <TD className="text-right">{p.protectedNow}</TD>
                    <TD className="text-right">{p.booked}</TD>
                    <TD className="text-price text-right font-semibold whitespace-nowrap">
                      {formatINR(p.duePaise)}
                    </TD>
                    <TD className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("editLabel", { name: p.name })}
                        onClick={() => setEditing(p)}
                      >
                        <Pencil aria-hidden /> {p.hasProfile ? t("edit") : t("setUp")}
                      </Button>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="grid gap-3 md:hidden">
            {data.partners.map((p) => (
              <li
                key={p.userId}
                className="glass-shine rounded-[var(--radius-card)] p-4"
                data-testid="channel-partner"
              >
                <p className="text-ink text-[15px] font-semibold">{p.firmName ?? p.name}</p>
                <p className="text-ink-muted text-[12px]">
                  {p.firmName ? p.name : t("notSetUp")} · {formatBps(p.payoutBps)}
                </p>
                <p className="text-ink-soft mt-1 text-[13px]">
                  {t("col.registered")}: {p.registered} · {t("col.booked")}: {p.booked} ·{" "}
                  {t("col.due")}: {formatINR(p.duePaise)}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-2"
                  aria-label={t("editLabel", { name: p.name })}
                  onClick={() => setEditing(p)}
                >
                  <Pencil aria-hidden /> {p.hasProfile ? t("edit") : t("setUp")}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing ? <ProfileDialog p={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function ProfileDialog({ p, onClose }: { p: PartnerRow; onClose: () => void }) {
  const t = useTranslations("channel.settings");
  const tc = useTranslations("channel");
  const { run, pending, error, fieldErr } = useRun();
  const [firmName, setFirm] = useState(p.firmName ?? "");
  const [reraNumber, setRera] = useState(p.reraNumber ?? "");
  const [payoutPercent, setRate] = useState(String(p.payoutBps / 100));
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("editTitle")} description={t("editBody")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveChannelProfileAction({ userId: p.userId, firmName, reraNumber, payoutPercent }),
              onClose,
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("firm")} htmlFor="cp-firm" error={fieldErr("firmName")}>
            <Input
              id="cp-firm"
              maxLength={120}
              value={firmName}
              onChange={(e) => setFirm(e.target.value)}
              required
            />
          </Field>
          <Field label={t("reraLabel")} htmlFor="cp-rera" error={fieldErr("reraNumber")}>
            <Input
              id="cp-rera"
              maxLength={40}
              value={reraNumber}
              onChange={(e) => setRera(e.target.value)}
            />
          </Field>
          <Field
            label={t("rateLabel")}
            htmlFor="cp-rate"
            hint={t("rateHint")}
            error={fieldErr("payoutPercent")}
          >
            <Input
              id="cp-rate"
              inputMode="decimal"
              maxLength={6}
              value={payoutPercent}
              onChange={(e) => setRate(e.target.value)}
              required
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {tc("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Bookings → Partner payouts ----------------------------------------------------------------------

type PayoutRow = ChannelPayoutList["rows"][number];

export function PartnerPayouts({ data }: { data: ChannelPayoutList }) {
  const t = useTranslations("channel.payouts");
  const [paying, setPaying] = useState<PayoutRow | null>(null);
  const [rating, setRating] = useState<PayoutRow | null>(null);
  const firm = (r: PayoutRow) => r.firmName ?? r.partnerName;
  if (!data.rows.length)
    return <EmptyState icon={Handshake} title={t("emptyTitle")} body={t("emptyBody")} />;
  const actions = (r: PayoutRow) =>
    r.status === "due" ? (
      <div className="flex flex-wrap justify-end gap-1">
        {data.can.pay ? (
          <Button
            size="sm"
            aria-label={t("markPaidFor", { firm: firm(r), amount: formatINR(r.amountPaise) })}
            onClick={() => setPaying(r)}
          >
            <BadgeCheck aria-hidden /> {t("markPaid")}
          </Button>
        ) : null}
        {data.can.rate ? (
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("changeRateFor", { firm: firm(r) })}
            onClick={() => setRating(r)}
          >
            {t("changeRate")}
          </Button>
        ) : null}
      </div>
    ) : null;
  const status = (r: PayoutRow) => (
    <div className="flex flex-wrap items-center gap-1">
      <PayoutStatusChip status={r.status} />
      {r.bookingStage === "cancelled" && r.status !== "cancelled" ? (
        <StatusChip tone="rose">{t("bookingCancelled")}</StatusChip>
      ) : null}
    </div>
  );
  return (
    <>
      <div className="hidden md:block">
        <Table>
          <THead>
            <tr>
              <TH>{t("col.partner")}</TH>
              <TH>{t("col.booking")}</TH>
              <TH className="text-right">{t("col.agreement")}</TH>
              <TH className="text-right">{t("col.rate")}</TH>
              <TH className="text-right">{t("col.amount")}</TH>
              <TH>{t("col.status")}</TH>
              <TH>
                <span className="sr-only">{t("markPaid")}</span>
              </TH>
            </tr>
          </THead>
          <TBody>
            {data.rows.map((r) => (
              <TR key={r.id} data-testid="payout-row">
                <TD>
                  <p className="text-ink font-medium">{firm(r)}</p>
                  {r.firmName && r.firmName !== r.partnerName ? (
                    <p className="text-ink-muted text-[12px]">{r.partnerName}</p>
                  ) : null}
                </TD>
                <TD>
                  <Link
                    href={`/bookings/${r.bookingId}`}
                    className="tap-area text-brand-900 font-medium hover:underline"
                  >
                    {[r.projectName, r.unitNumber].filter(Boolean).join(" · ") || "—"}
                  </Link>
                  <p className="text-ink-muted text-[12px]">{formatDate(r.bookedOn)}</p>
                </TD>
                <TD className="text-right whitespace-nowrap">{formatINR(r.agreementValuePaise)}</TD>
                <TD className="text-right">{formatBps(r.payoutBps)}</TD>
                <TD className="text-price text-right font-semibold whitespace-nowrap">
                  {formatINR(r.amountPaise)}
                </TD>
                <TD>
                  {status(r)}
                  {r.status === "paid" && r.paidOn ? (
                    <p className="text-ink-muted mt-1 text-[12px]">
                      {t("paidOn2", { date: formatDate(r.paidOn) })}
                      {r.reference ? ` · ${r.reference}` : ""}
                    </p>
                  ) : null}
                </TD>
                <TD>{actions(r)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      <ul className="grid gap-3 md:hidden">
        {data.rows.map((r) => (
          <li
            key={r.id}
            className="glass-shine rounded-[var(--radius-card)] p-4"
            data-testid="payout-row"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-ink text-[15px] font-semibold">{firm(r)}</p>
              {status(r)}
            </div>
            <Link
              href={`/bookings/${r.bookingId}`}
              className="tap-area text-brand-900 text-[13px] hover:underline"
            >
              {[r.projectName, r.unitNumber].filter(Boolean).join(" · ") || "—"} ·{" "}
              {formatDate(r.bookedOn)}
            </Link>
            <p className="text-price mt-2 text-[22px] font-semibold">
              {formatINR(r.amountPaise)}{" "}
              <span className="text-ink-muted text-[12px] font-normal">
                {formatBps(r.payoutBps)}
              </span>
            </p>
            <div className="mt-2">{actions(r)}</div>
          </li>
        ))}
      </ul>
      {paying ? <PaidDialog r={paying} onClose={() => setPaying(null)} /> : null}
      {rating ? <RateDialog r={rating} onClose={() => setRating(null)} /> : null}
    </>
  );
}

function PaidDialog({ r, onClose }: { r: PayoutRow; onClose: () => void }) {
  const t = useTranslations("channel.payouts");
  const tc = useTranslations("channel");
  const { run, pending, error, fieldErr } = useRun();
  const [paidOn, setPaidOn] = useState(istDateKey(new Date()));
  const [reference, setRef] = useState("");
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={t("paidTitle")}
        description={t("paidBody", {
          amount: formatINR(r.amountPaise),
          firm: r.firmName ?? r.partnerName,
        })}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => markPayoutPaidAction({ id: r.id, paidOn, reference }), onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("paidOn")} htmlFor="po-date" error={fieldErr("paidOn")}>
            <Input
              id="po-date"
              type="date"
              value={paidOn}
              onChange={(e) => setPaidOn(e.target.value)}
              required
            />
          </Field>
          <Field
            label={t("reference")}
            htmlFor="po-ref"
            hint={t("referenceHint")}
            error={fieldErr("reference")}
          >
            <Input
              id="po-ref"
              maxLength={60}
              value={reference}
              onChange={(e) => setRef(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              <BadgeCheck aria-hidden /> {t("markPaid")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RateDialog({ r, onClose }: { r: PayoutRow; onClose: () => void }) {
  const t = useTranslations("channel.payouts");
  const tc = useTranslations("channel");
  const { run, pending, error, fieldErr } = useRun();
  const [payoutPercent, setRate] = useState(String(r.payoutBps / 100));
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("rateTitle")} description={t("rateBody")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => setPayoutRateAction({ id: r.id, payoutPercent }), onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("rateLabel")} htmlFor="po-rate" error={fieldErr("payoutPercent")}>
            <Input
              id="po-rate"
              inputMode="decimal"
              maxLength={6}
              value={payoutPercent}
              onChange={(e) => setRate(e.target.value)}
              required
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {tc("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Lead page: who registered this buyer ----------------------------------------------------------

export function LeadRegistrationNote({ reg }: { reg: NonNullable<LeadRegistration> }) {
  const t = useTranslations("channel.lead");
  const tc = useTranslations("channel");
  const { run, pending, error } = useRun();
  const [releasing, setReleasing] = useState(false);
  const [reason, setReason] = useState("");
  const live = reg.state === "protected" || reg.state === "expired";
  return (
    <div
      className="glass-inset rounded-2xl p-4 text-[13px]"
      data-testid="lead-registration"
      role="note"
    >
      {error ? (
        <Alert tone="error" className="mb-2">
          {error}
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Handshake aria-hidden className="text-brand-700 size-4" />
        <p className="text-ink font-semibold">
          {t("registeredBy", { firm: reg.firmName ?? reg.partnerName })}
        </p>
        <RegistrationChip state={reg.state} />
      </div>
      <p className="text-ink-soft mt-1">
        {reg.firmName && reg.firmName !== reg.partnerName
          ? `${t("person", { name: reg.partnerName })} · `
          : ""}
        {reg.state === "released" && reg.releaseReason
          ? t("released", { reason: reg.releaseReason })
          : reg.state === "booked"
            ? t("booked")
            : reg.state === "lost"
              ? t("lost")
              : reg.protectedUntil > new Date()
                ? t("until", { date: formatDate(reg.protectedUntil) })
                : t("ended", { date: formatDate(reg.protectedUntil) })}
      </p>
      {reg.viaOtherLead ? <p className="text-ink-muted mt-1">{t("viaOther")}</p> : null}
      {reg.can.manage && live ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => run(() => extendRegistrationAction({ id: reg.id }))}
          >
            <CalendarPlus aria-hidden /> {t("extend")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setReleasing(true)}>
            <X aria-hidden /> {t("release")}
          </Button>
        </div>
      ) : null}
      {releasing ? (
        <Dialog open onOpenChange={(v) => !v && setReleasing(false)}>
          <DialogContent title={t("releaseTitle")} description={t("releaseBody")}>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  () => releaseRegistrationAction({ id: reg.id, reason }),
                  () => setReleasing(false),
                );
              }}
            >
              {error ? <Alert tone="error">{error}</Alert> : null}
              <Field label={t("reason")} htmlFor="rel-reason">
                <Input
                  id="rel-reason"
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setReleasing(false)}>
                  {tc("cancel")}
                </Button>
                <Button type="submit" variant="danger" disabled={pending}>
                  {t("releaseConfirm")}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
