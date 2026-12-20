"use client";
import { CalendarClock, FileSignature, KeyRound, RefreshCw, LogOut } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { EmptyState } from "@/components/crm/blocks";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import { formatDate, formatINR, formatINRFull, formatRent, istDateKey } from "@/lib/format";
import { LEASE_RENEWAL_DAYS } from "@/lib/inventory-options";
import { daysUntil, escalatedRent, leaseEnd, nextDay } from "@/lib/leases";
import { createLeaseAction, endLeaseAction, renewLeaseAction } from "@/server/actions/leases";
import type { LeaseList as LeaseListData, LeaseRow } from "@/server/queries/leases";
import { typedAmount } from "./dialogs";

export type TenantLead = { id: string; name: string; purpose: string };
type LeaseView = Pick<
  LeaseRow,
  | "id"
  | "status"
  | "startOn"
  | "endOn"
  | "months"
  | "lockInMonths"
  | "noticeMonths"
  | "rentPaise"
  | "depositPaise"
  | "escalationBps"
  | "tenantName"
  | "leadId"
>;

/** How soon an active lease ends: amber inside the renewal window, rose once it is over. */
export function LeaseEndChip({ endOn, today }: { endOn: string; today: string }) {
  const t = useTranslations("leases");
  const days = daysUntil(today, endOn);
  const tone: ChipTone = days < 0 ? "rose" : days <= LEASE_RENEWAL_DAYS ? "amber" : "emerald";
  return (
    <StatusChip tone={tone}>
      {days < 0 ? t("overdue") : days === 0 ? t("endsToday") : t("endsIn", { days })}
    </StatusChip>
  );
}

/** The active lease on a listing card: who, until when, and renew or end. */
export function LeaseSummary({ lease, canManage }: { lease: LeaseView; canManage: boolean }) {
  const t = useTranslations("leases");
  const [open, setOpen] = useState<"renew" | "end" | null>(null);
  const today = istDateKey(new Date());
  return (
    <div className="glass-inset mt-3 rounded-2xl p-3" data-testid="lease-summary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink text-[13px]">
          <KeyRound className="text-brand-700 mr-1 inline size-3.5" aria-hidden />
          {lease.tenantName
            ? t.rich("letTo", {
                name: lease.tenantName,
                date: formatDate(lease.endOn),
                lead: (chunks) =>
                  lease.leadId ? (
                    <Link href={`/leads/${lease.leadId}`} className="font-medium underline">
                      {chunks}
                    </Link>
                  ) : (
                    chunks
                  ),
              })
            : t("letUntil", { date: formatDate(lease.endOn) })}
        </p>
        <LeaseEndChip endOn={lease.endOn} today={today} />
      </div>
      {canManage ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setOpen("renew")}>
            <RefreshCw aria-hidden /> {t("renew")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setOpen("end")}>
            <LogOut aria-hidden /> {t("end")}
          </Button>
        </div>
      ) : null}
      {open === "renew" ? (
        <RenewLeaseDialog lease={lease} onClose={() => setOpen(null)} />
      ) : open === "end" ? (
        <EndLeaseDialog lease={lease} onClose={() => setOpen(null)} />
      ) : null}
    </div>
  );
}

/** Term fields shared by signing and renewing. */
function TermFields({
  d,
  set,
  err,
  fixedStart,
}: {
  d: Term;
  set: (p: Partial<Term>) => void;
  err: (k: string) => string | undefined;
  fixedStart?: boolean;
}) {
  const t = useTranslations("leases.form");
  const months = Number(d.months);
  const end = d.startOn && months >= 1 && months <= 120 ? leaseEnd(d.startOn, months) : null;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("startOn")} htmlFor="lz-start" error={err("startOn")}>
          <Input
            id="lz-start"
            type="date"
            value={d.startOn}
            readOnly={fixedStart}
            onChange={(e) => set({ startOn: e.target.value })}
            required
          />
        </Field>
        <Field
          label={t("months")}
          htmlFor="lz-months"
          error={err("months")}
          hint={end ? t("endsOn", { date: formatDate(end) }) : t("monthsHint")}
        >
          <Input
            id="lz-months"
            inputMode="numeric"
            value={d.months}
            onChange={(e) => set({ months: e.target.value })}
            required
          />
        </Field>
        <Field label={t("rent")} htmlFor="lz-rent" error={err("rent")} hint={t("rentHint")}>
          <Input
            id="lz-rent"
            value={d.rent}
            onChange={(e) => set({ rent: e.target.value })}
            required
          />
        </Field>
        <Field label={t("deposit")} htmlFor="lz-deposit" error={err("deposit")}>
          <Input
            id="lz-deposit"
            value={d.deposit}
            onChange={(e) => set({ deposit: e.target.value })}
          />
        </Field>
        <Field label={t("lockIn")} htmlFor="lz-lock" error={err("lockInMonths")}>
          <Input
            id="lz-lock"
            inputMode="numeric"
            value={d.lockInMonths}
            onChange={(e) => set({ lockInMonths: e.target.value })}
          />
        </Field>
        <Field label={t("notice")} htmlFor="lz-notice" error={err("noticeMonths")}>
          <Input
            id="lz-notice"
            inputMode="numeric"
            value={d.noticeMonths}
            onChange={(e) => set({ noticeMonths: e.target.value })}
          />
        </Field>
        <Field
          label={t("escalation")}
          htmlFor="lz-esc"
          error={err("escalationPct")}
          hint={t("escalationHint")}
        >
          <Input
            id="lz-esc"
            inputMode="decimal"
            value={d.escalationPct}
            onChange={(e) => set({ escalationPct: e.target.value })}
          />
        </Field>
      </div>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="text-ink mb-1 text-[14px] font-medium sm:col-span-2">
          {t("brokerage")}
        </legend>
        <Field label={t("brokerageOwner")} htmlFor="lz-bo" error={err("brokerageOwner")}>
          <Input
            id="lz-bo"
            value={d.brokerageOwner}
            onChange={(e) => set({ brokerageOwner: e.target.value })}
          />
        </Field>
        <Field label={t("brokerageTenant")} htmlFor="lz-bt" error={err("brokerageTenant")}>
          <Input
            id="lz-bt"
            value={d.brokerageTenant}
            onChange={(e) => set({ brokerageTenant: e.target.value })}
          />
        </Field>
        <p className="text-ink-muted -mt-2 text-[12px] sm:col-span-2">{t("brokerageHint")}</p>
      </fieldset>
      <Field label={t("notes")} htmlFor="lz-notes" error={err("notes")}>
        <Textarea
          id="lz-notes"
          rows={2}
          maxLength={1000}
          value={d.notes}
          onChange={(e) => set({ notes: e.target.value })}
        />
      </Field>
    </>
  );
}

type Term = {
  startOn: string;
  months: string;
  rent: string;
  deposit: string;
  lockInMonths: string;
  noticeMonths: string;
  escalationPct: string;
  brokerageOwner: string;
  brokerageTenant: string;
  notes: string;
};
const termPayload = (d: Term) => ({
  months: d.months,
  rent: d.rent,
  deposit: d.deposit,
  lockInMonths: d.lockInMonths || "0",
  noticeMonths: d.noticeMonths || "0",
  escalationPct: d.escalationPct || "0",
  brokerageOwner: d.brokerageOwner,
  brokerageTenant: d.brokerageTenant,
  notes: d.notes,
});

/** Sign a lease for a rental home with the tenant's enquiry. */
export function NewLeaseDialog({
  unit,
  leads,
  onClose,
}: {
  unit: { id: string; rentPaise: bigint | null; depositPaise: bigint | null };
  leads: TenantLead[];
  onClose: () => void;
}) {
  const t = useTranslations("leases.form");
  const { run, pending, error, fieldErr } = useRun();
  const [leadId, setLeadId] = useState(leads.find((l) => l.purpose === "rent")?.id ?? "");
  const [d, setD] = useState<Term>({
    startOn: istDateKey(new Date()),
    months: "11",
    rent: typedAmount(unit.rentPaise),
    deposit: typedAmount(unit.depositPaise),
    lockInMonths: "0",
    noticeMonths: "1",
    escalationPct: "5",
    brokerageOwner: "",
    brokerageTenant: "",
    notes: "",
  });
  const set = (p: Partial<Term>) => setD((x) => ({ ...x, ...p }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t("title")} description={t("body")} className="sm:max-w-2xl">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                createLeaseAction({
                  unitId: unit.id,
                  leadId,
                  startOn: d.startOn,
                  ...termPayload(d),
                }),
              onClose,
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("tenant")} htmlFor="lz-lead" error={fieldErr("leadId")}>
            <Select
              id="lz-lead"
              value={leadId}
              onChange={(e) => setLeadId(e.target.value)}
              required
            >
              <option value="">{leads.length ? t("pickTenant") : t("noTenants")}</option>
              {leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.purpose === "rent" ? t("tenantRent", { name: l.name }) : l.name}
                </option>
              ))}
            </Select>
          </Field>
          <TermFields d={d} set={set} err={fieldErr} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending || !leadId}>
              <FileSignature aria-hidden /> {t("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenewLeaseDialog({ lease, onClose }: { lease: LeaseView; onClose: () => void }) {
  const t = useTranslations("leases.form");
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<Term>({
    startOn: nextDay(lease.endOn),
    months: String(lease.months),
    rent: typedAmount(escalatedRent(lease.rentPaise, lease.escalationBps)),
    deposit: typedAmount(lease.depositPaise),
    lockInMonths: String(lease.lockInMonths),
    noticeMonths: String(lease.noticeMonths),
    escalationPct: String(lease.escalationBps / 100),
    brokerageOwner: "",
    brokerageTenant: "",
    notes: "",
  });
  const set = (p: Partial<Term>) => setD((x) => ({ ...x, ...p }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t("renewTitle")}
        description={t("renewBody", { rent: formatRent(lease.rentPaise) })}
        className="sm:max-w-2xl"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => renewLeaseAction({ leaseId: lease.id, ...termPayload(d) }), onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <TermFields d={d} set={set} err={fieldErr} fixedStart />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              <RefreshCw aria-hidden /> {t("renewSave")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EndLeaseDialog({ lease, onClose }: { lease: LeaseView; onClose: () => void }) {
  const t = useTranslations("leases.form");
  const { run, pending, error, fieldErr } = useRun();
  const today = istDateKey(new Date());
  const [outcome, setOutcome] = useState<"ended" | "cancelled">("ended");
  const [endedOn, setEndedOn] = useState(today < lease.endOn ? today : lease.endOn);
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t("endTitle")} description={t("endBody")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => endLeaseAction({ leaseId: lease.id, outcome, endedOn, reason }), onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("outcome")} htmlFor="lz-outcome">
            <Select
              id="lz-outcome"
              value={outcome}
              onChange={(e) => setOutcome(e.target.value === "cancelled" ? "cancelled" : "ended")}
            >
              <option value="ended">{t("outcomeEnded")}</option>
              <option value="cancelled">{t("outcomeCancelled")}</option>
            </Select>
          </Field>
          <Field label={t("endedOn")} htmlFor="lz-ended" error={fieldErr("endedOn")}>
            <Input
              id="lz-ended"
              type="date"
              value={endedOn}
              onChange={(e) => setEndedOn(e.target.value)}
              required
            />
          </Field>
          <Field label={t("reason")} htmlFor="lz-reason" error={fieldErr("reason")}>
            <Input
              id="lz-reason"
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="danger" disabled={pending}>
              <LogOut aria-hidden /> {t("endSave")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Leases tab -------------------------------------------------------------------------------------

const VIEWS = ["active", "ending", "past"] as const;

export function LeaseList({ d }: { d: LeaseListData }) {
  const t = useTranslations("leases");
  const [acting, setActing] = useState<{ lease: LeaseRow; mode: "renew" | "end" } | null>(null);
  const kpis = [
    { label: t("kpi.active"), value: String(d.summary.active) },
    { label: t("kpi.ending", { days: LEASE_RENEWAL_DAYS }), value: String(d.summary.ending) },
    { label: t("kpi.rent"), value: formatINR(d.summary.rentPaise) },
    { label: t("kpi.brokerage", { fy: d.fy }), value: formatINR(d.summary.brokeragePaise) },
  ];
  const home = (l: LeaseRow) =>
    [l.society, l.unitNumber].filter(Boolean).join(" · ") + (l.locality ? `, ${l.locality}` : "");
  const tenant = (l: LeaseRow) =>
    l.tenantName && l.leadId ? (
      <Link href={`/leads/${l.leadId}`} className="text-brand-900 hover:underline">
        {l.tenantName}
      </Link>
    ) : (
      <span className="text-ink-muted">{t("hiddenTenant")}</span>
    );
  const status = (l: LeaseRow) =>
    l.status === "active" ? (
      <LeaseEndChip endOn={l.endOn} today={d.today} />
    ) : (
      <StatusChip tone={l.status === "renewed" ? "sky" : "neutral"}>
        {t(`status.${l.status}`)}
      </StatusChip>
    );
  const actions = (l: LeaseRow) =>
    d.can.manage && l.status === "active" ? (
      <span className="flex gap-1">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setActing({ lease: l, mode: "renew" })}
        >
          <RefreshCw aria-hidden /> {t("renew")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setActing({ lease: l, mode: "end" })}>
          <LogOut aria-hidden /> {t("end")}
        </Button>
      </span>
    ) : null;

  return (
    <div className="space-y-5">
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <li key={k.label}>
            <Card className="p-4">
              <p className="text-ink-muted text-[12px]">{k.label}</p>
              <p className="text-brand-900 text-kpi font-semibold tracking-tight">{k.value}</p>
            </Card>
          </li>
        ))}
      </ul>
      <nav aria-label={t("views")} className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <Link
            key={v}
            href={v === "active" ? "/inventory?tab=leases" : `/inventory?tab=leases&view=${v}`}
            aria-current={v === d.view ? "page" : undefined}
            className={cn(
              "focus-visible:ring-brand-600 inline-flex h-10 items-center rounded-full px-4 text-[14px] font-medium focus-visible:ring-2 focus-visible:outline-none",
              v === d.view
                ? "bg-brand-900 text-white"
                : "glass-inset text-ink-soft hover:text-brand-900",
            )}
          >
            {t(`view.${v}`)}
          </Link>
        ))}
      </nav>
      {!d.leases.length ? (
        <EmptyState icon={CalendarClock} title={t("emptyTitle")} body={t(`empty.${d.view}`)} />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH>{t("cols.home")}</TH>
                  <TH>{t("cols.tenant")}</TH>
                  <TH>{t("cols.rent")}</TH>
                  <TH>{t("cols.term")}</TH>
                  <TH>{t("cols.status")}</TH>
                  <TH>
                    <span className="sr-only">{t("cols.actions")}</span>
                  </TH>
                </TR>
              </THead>
              <TBody>
                {d.leases.map((l) => (
                  <TR key={l.id} data-testid="lease-row">
                    <TD>
                      <Link
                        href={`/inventory/owners/${l.ownerId}`}
                        className="text-brand-900 font-medium hover:underline"
                      >
                        {home(l)}
                      </Link>
                      <p className="text-ink-muted text-[12px]">
                        {t("ownerLine", { name: l.ownerName })}
                      </p>
                    </TD>
                    <TD className="whitespace-nowrap">{tenant(l)}</TD>
                    <TD className="text-brand-900 font-semibold whitespace-nowrap">
                      {formatINRFull(l.rentPaise)}
                    </TD>
                    <TD className="text-ink-soft text-[13px] whitespace-nowrap">
                      {formatDate(l.startOn)} – {formatDate(l.endedOn ?? l.endOn)}
                    </TD>
                    <TD>{status(l)}</TD>
                    <TD>{actions(l)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="grid gap-3 md:hidden">
            {d.leases.map((l) => (
              <li key={l.id} className="glass-shine rounded-[var(--radius-card)] p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link
                    href={`/inventory/owners/${l.ownerId}`}
                    className="text-brand-900 font-semibold hover:underline"
                  >
                    {home(l)}
                  </Link>
                  {status(l)}
                </div>
                <p className="mt-1 text-[13px]">{tenant(l)}</p>
                <p className="text-price mt-2 text-[17px] font-semibold">
                  {formatRent(l.rentPaise)}
                </p>
                <p className="text-ink-muted text-[12px]">
                  {formatDate(l.startOn)} – {formatDate(l.endedOn ?? l.endOn)}
                </p>
                <div className="mt-3">{actions(l)}</div>
              </li>
            ))}
          </ul>
        </>
      )}
      {acting?.mode === "renew" ? (
        <RenewLeaseDialog lease={acting.lease} onClose={() => setActing(null)} />
      ) : acting?.mode === "end" ? (
        <EndLeaseDialog lease={acting.lease} onClose={() => setActing(null)} />
      ) : null}
    </div>
  );
}
