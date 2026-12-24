"use client";
import {
  CircleCheck,
  FileText,
  Home,
  Pencil,
  RotateCcw,
  Ticket,
  Undo2,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { PAYMENT_MODES } from "@/components/bookings/chips";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { typedAmount } from "@/components/inventory/dialogs";
import { useRun } from "@/components/leads/lead-panels";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  convertEoiAction,
  eoiSettingsAction,
  recordEoiAction,
  refundEoiAction,
  updateEoiAction,
} from "@/server/actions/eoi";
import type { EoiRow } from "@/server/domain/eoi";
import type { EoiBoardData, LeadEoisData } from "@/server/queries/eoi";
import { cn } from "@/lib/cn";
import { FLOOR_BANDS, rankUnits, type EoiStatus, type FloorBand } from "@/lib/eoi";
import { formatBhk, formatDate, formatINR, formatINRFull } from "@/lib/format";

const TONE: Record<EoiStatus, ChipTone> = {
  active: "amber",
  converted: "emerald",
  refunded: "neutral",
};

export function EoiStatusChip({ status }: { status: EoiStatus }) {
  const t = useTranslations("eoi.status");
  return <StatusChip tone={TONE[status]}>{t(status)}</StatusChip>;
}

/** "3, 4 BHK · Tower A · Higher floors · up to ₹1.2 Cr", or "Any flat". */
export function useWishes() {
  const t = useTranslations("eoi");
  return (e: Pick<EoiRow, "bhk" | "towerName" | "floorBand" | "budgetMaxPaise">) =>
    [
      e.bhk.length ? formatBhk(e.bhk) : null,
      e.towerName,
      e.floorBand !== "any" ? t(`floorBands.${e.floorBand}`) : null,
      e.budgetMaxPaise !== null ? t("upTo", { amount: formatINR(e.budgetMaxPaise) }) : null,
    ]
      .filter(Boolean)
      .join(" · ") || t("anyFlat");
}

// ---- The project's EOI tab ------------------------------------------------------------------------

export function EoiBoard({ d, today }: { d: EoiBoardData; today: string }) {
  const t = useTranslations("eoi");
  const tc = useTranslations("eoi.col");
  const wishes = useWishes();
  const [allot, setAllot] = useState<EoiRow | null>(null);
  const [refund, setRefund] = useState<EoiRow | null>(null);
  const [edit, setEdit] = useState<EoiRow | null>(null);
  const k = d.kpis;
  const firstActive = d.rows.find((r) => r.status === "active")?.queueNo;
  const tiles = [
    { label: t("kpi.active"), value: String(k.active), icon: Ticket },
    { label: t("kpi.held"), value: formatINR(k.heldPaise), icon: Wallet },
    { label: t("kpi.converted"), value: String(k.converted), icon: CircleCheck },
    { label: t("kpi.refunded"), value: String(k.refunded), icon: Undo2 },
  ];

  const actions = (r: EoiRow) => (
    <div className="flex flex-wrap justify-end gap-1">
      <a
        href={`/api/eois/${r.id}/pdf`}
        target="_blank"
        rel="noopener"
        className={buttonVariants({ variant: "ghost", size: "sm" })}
        aria-label={`${t("receipt")} ${r.label}`}
      >
        <FileText aria-hidden />
      </a>
      {r.status === "active" && d.can.record ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`${t("edit")} ${r.label}`}
          onClick={() => setEdit(r)}
        >
          <Pencil aria-hidden />
        </Button>
      ) : null}
      {r.status === "active" && d.can.allot ? (
        <>
          <Button variant="ghost" size="sm" onClick={() => setRefund(r)}>
            <RotateCcw aria-hidden /> {t("refund")}
          </Button>
          <Button
            size="sm"
            variant={r.queueNo === firstActive ? "primary" : "secondary"}
            onClick={() => setAllot(r)}
          >
            <Home aria-hidden /> {t("allot")}
          </Button>
        </>
      ) : null}
    </div>
  );
  const outcome = (r: EoiRow) =>
    r.status === "converted" && r.bookingId ? (
      <Link
        href={`/bookings/${r.bookingId}`}
        className="tap-area text-brand-800 text-[12px] font-medium hover:underline"
      >
        {t("bookedUnit", { unit: r.unitNumber ?? "—" })}
      </Link>
    ) : r.status === "refunded" && r.refundedOn ? (
      <span className="text-ink-muted text-[12px]">
        {t("refundedLine", {
          amount: formatINRFull(r.refundPaise ?? 0n),
          date: formatDate(r.refundedOn),
        })}
      </span>
    ) : null;

  return (
    <div className="space-y-4" data-testid="eoi-board">
      <EoiWindow d={d} />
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
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-ink-muted mt-0.5 mb-3 max-w-2xl text-[13px]">{t("subtitle")}</p>
        {d.rows.length === 0 ? (
          <p className="text-ink-muted glass-inset rounded-xl p-4 text-[14px]">
            {d.project.eoiOpen ? t("empty") : t("emptyClosed")}
          </p>
        ) : (
          <>
            <table className="hidden w-full text-[14px] md:table">
              <thead>
                <tr className="text-ink-muted border-line border-b text-left text-[12px] uppercase">
                  <th className="py-2 pr-3 font-medium">{tc("queue")}</th>
                  <th className="py-2 pr-3 font-medium">{tc("buyer")}</th>
                  <th className="py-2 pr-3 font-medium">{tc("token")}</th>
                  <th className="py-2 pr-3 font-medium">{tc("wishes")}</th>
                  <th className="py-2 pr-3 font-medium">{tc("status")}</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr
                    key={r.id}
                    className="border-line border-b last:border-0"
                    data-testid="eoi-row"
                  >
                    <td className="text-brand-900 py-3 pr-3 font-semibold tabular-nums">
                      {r.label}
                    </td>
                    <td className="py-3 pr-3">
                      <Link
                        href={`/leads/${r.leadId}`}
                        className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                      >
                        {r.buyerName}
                      </Link>
                      <p className="text-ink-muted text-[12px]">{r.ownerName ?? "—"}</p>
                    </td>
                    <td className="py-3 pr-3">
                      <p className="text-price font-semibold">{formatINR(r.tokenPaise)}</p>
                      <p className="text-ink-muted text-[12px]">{formatDate(r.paidOn)}</p>
                    </td>
                    <td className="text-ink-soft py-3 pr-3 text-[13px]">{wishes(r)}</td>
                    <td className="py-3 pr-3">
                      <EoiStatusChip status={r.status} />
                      <div>{outcome(r)}</div>
                    </td>
                    <td className="py-3">{actions(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-line divide-y md:hidden">
              {d.rows.map((r) => (
                <li key={r.id} className="space-y-2 py-3" data-testid="eoi-card">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-brand-900 font-semibold">
                        <span className="tabular-nums">{r.label}</span> ·{" "}
                        <Link href={`/leads/${r.leadId}`} className="tap-area hover:underline">
                          {r.buyerName}
                        </Link>
                      </p>
                      <p className="text-ink-muted text-[12px]">
                        {formatINR(r.tokenPaise)} · {formatDate(r.paidOn)}
                      </p>
                    </div>
                    <EoiStatusChip status={r.status} />
                  </div>
                  <p className="text-ink-soft text-[13px]">{wishes(r)}</p>
                  {outcome(r)}
                  {actions(r)}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {allot ? (
        <AllotDialog
          d={d}
          e={allot}
          today={today}
          ahead={d.rows.filter((r) => r.status === "active" && r.queueNo < allot.queueNo).length}
          onOpenChange={(o) => !o && setAllot(null)}
        />
      ) : null}
      {refund ? (
        <RefundDialog e={refund} today={today} onOpenChange={(o) => !o && setRefund(null)} />
      ) : null}
      {edit ? (
        <EoiFormDialog
          mode={{ kind: "edit", eoi: edit }}
          projects={[
            {
              id: d.project.id,
              name: d.project.name,
              eoiTokenPaise: d.project.eoiTokenPaise,
              bhkOptions: d.project.bhkOptions,
              towers: d.towers,
            },
          ]}
          today={today}
          onOpenChange={(o) => !o && setEdit(null)}
        />
      ) : null}
    </div>
  );
}

function EoiWindow({ d }: { d: EoiBoardData }) {
  const t = useTranslations("eoi.window");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(d.project.eoiOpen);
  const [token, setToken] = useState(typedAmount(d.project.eoiTokenPaise));
  const [launchOn, setLaunchOn] = useState(d.project.launchOn ?? "");
  const [saved, setSaved] = useState(false);
  const p = d.project;
  const token$ = p.eoiTokenPaise !== null ? formatINR(p.eoiTokenPaise) : t("noToken");
  const summary = (
    <p className="text-ink-soft text-[13px]">
      {p.launchOn
        ? t("summary", { token: token$, date: formatDate(p.launchOn) })
        : t("summaryNoDate", { token: token$ })}
    </p>
  );
  return (
    <section className="glass-shine rounded-[var(--radius-card)] p-5" data-testid="eoi-window">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <StatusChip tone={p.eoiOpen ? "emerald" : "neutral"}>
          {p.eoiOpen ? t("open") : t("closed")}
        </StatusChip>
      </div>
      {!d.can.settings ? (
        summary
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(false);
            run(
              () => eoiSettingsAction({ projectId: p.id, open, token, launchOn }),
              () => setSaved(true),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {saved ? <Alert tone="success">{t("saved")}</Alert> : null}
          <label className="flex min-h-10 items-center gap-3 text-[14px]">
            <Switch checked={open} onCheckedChange={setOpen} aria-label={t("openLabel")} />
            <span className="text-ink">{t("openLabel")}</span>
          </label>
          <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field
              label={t("token")}
              htmlFor="eoi-token"
              hint={t("tokenHint")}
              error={fieldErr("token")}
            >
              <Input
                id="eoi-token"
                inputMode="decimal"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
            <Field label={t("launchOn")} htmlFor="eoi-launch" error={fieldErr("launchOn")}>
              <Input
                id="eoi-launch"
                type="date"
                value={launchOn}
                onChange={(e) => setLaunchOn(e.target.value)}
              />
            </Field>
            <Button type="submit" loading={pending} className="sm:mb-[22px]">
              {t("save")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function AllotDialog({
  d,
  e,
  today,
  ahead,
  onOpenChange,
}: {
  d: EoiBoardData;
  e: EoiRow;
  today: string;
  ahead: number;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("eoi");
  const { run, pending, error, fieldErr } = useRun();
  const ranked = useMemo(
    () =>
      rankUnits(
        d.units,
        {
          bhk: e.bhk,
          towerId: e.towerId,
          floorBand: e.floorBand,
          budgetMaxPaise: e.budgetMaxPaise,
        },
        d.topFloor,
      ).slice(0, 60),
    [d.units, d.topFloor, e],
  );
  const towerName = (id: string | null) => d.towers.find((x) => x.id === id)?.name ?? "";
  const [unitId, setUnitId] = useState(ranked[0]?.id ?? "");
  const [bookedOn, setBookedOn] = useState(today);
  const [value, setValue] = useState(typedAmount(ranked[0]?.pricePaise ?? null));
  const [outOfTurn, setOutOfTurn] = useState(false);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("allotTitle", { name: e.buyerName, queue: e.label })}>
        <form
          className="space-y-4"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(
              () =>
                convertEoiAction({
                  eoiId: e.id,
                  unitId,
                  bookedOn,
                  agreementValue: value,
                  outOfTurn,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <p className="text-ink-soft text-[14px]">{t("allotBody")}</p>
          {ranked.length === 0 ? (
            <Alert tone="info">{t("noUnits")}</Alert>
          ) : (
            <fieldset>
              <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("unit")}</legend>
              <div className="max-h-64 space-y-1 overflow-y-auto pr-1" role="radiogroup">
                {ranked.map((u) => (
                  <label
                    key={u.id}
                    className={cn(
                      "flex min-h-10 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-[14px]",
                      unitId === u.id ? "border-brand-600 bg-brand-50" : "border-line bg-white",
                    )}
                  >
                    <input
                      type="radio"
                      name="eoi-unit"
                      value={u.id}
                      checked={unitId === u.id}
                      onChange={() => {
                        setUnitId(u.id);
                        setValue(typedAmount(u.pricePaise));
                      }}
                      className="accent-brand-600"
                    />
                    <span className="text-ink flex-1 font-medium">
                      {[towerName(u.towerId), u.unitNumber].filter(Boolean).join(" · ")}
                      <span className="text-ink-muted block text-[12px] font-normal">
                        {[
                          u.bhk ? formatBhk([u.bhk]) : null,
                          u.floor !== null ? t("floorN", { n: u.floor }) : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    {u.pricePaise !== null ? (
                      <span className="text-price text-[13px] font-semibold">
                        {formatINR(u.pricePaise)}
                      </span>
                    ) : null}
                    <StatusChip
                      tone={u.score === 4 ? "emerald" : u.score >= 2 ? "sky" : "neutral"}
                      dot={false}
                    >
                      {t("match", { n: u.score })}
                    </StatusChip>
                  </label>
                ))}
              </div>
              {fieldErr("unitId") ? (
                <p className="mt-1 text-[12px] text-rose-700">{fieldErr("unitId")}</p>
              ) : null}
            </fieldset>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("bookedOn")} htmlFor="allot-on" error={fieldErr("bookedOn")}>
              <Input
                id="allot-on"
                type="date"
                required
                max={today}
                value={bookedOn}
                onChange={(ev) => setBookedOn(ev.target.value)}
              />
            </Field>
            <Field
              label={t("agreementValue")}
              htmlFor="allot-value"
              error={fieldErr("agreementValue")}
            >
              <Input
                id="allot-value"
                required
                inputMode="decimal"
                value={value}
                onChange={(ev) => setValue(ev.target.value)}
              />
            </Field>
          </div>
          {ahead > 0 ? (
            <div className="rounded-xl bg-amber-50 p-3 text-[13px] text-amber-900">
              <p>{t("ahead", { n: ahead })}</p>
              <label className="mt-2 flex min-h-10 items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={outOfTurn}
                  onChange={(ev) => setOutOfTurn(ev.target.checked)}
                  className="accent-brand-600 size-4"
                />
                {t("outOfTurn")}
              </label>
            </div>
          ) : null}
          <Button
            type="submit"
            className="w-full"
            loading={pending}
            disabled={!unitId || (ahead > 0 && !outOfTurn)}
          >
            <Home aria-hidden /> {t("confirmAllot")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RefundDialog({
  e,
  today,
  onOpenChange,
}: {
  e: EoiRow;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("eoi");
  const { run, pending, error, fieldErr } = useRun();
  const [on, setOn] = useState(today);
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("refundTitle", { name: e.buyerName, queue: e.label })}>
        <form
          className="space-y-4"
          onSubmit={(ev) => {
            ev.preventDefault();
            run(
              () => refundEoiAction({ eoiId: e.id, refundedOn: on, amount, reference }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <p className="text-ink-soft text-[14px]">
            {t("refundBody", { amount: formatINRFull(e.tokenPaise) })}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("refundedOn")} htmlFor="rf-on" error={fieldErr("refundedOn")}>
              <Input
                id="rf-on"
                type="date"
                required
                max={today}
                value={on}
                onChange={(ev) => setOn(ev.target.value)}
              />
            </Field>
            <Field label={t("refundAmount")} htmlFor="rf-amt" error={fieldErr("amount")}>
              <Input
                id="rf-amt"
                inputMode="decimal"
                placeholder={typedAmount(e.tokenPaise)}
                value={amount}
                onChange={(ev) => setAmount(ev.target.value)}
              />
            </Field>
          </div>
          <Field label={t("reference")} htmlFor="rf-ref" error={fieldErr("reference")}>
            <Input
              id="rf-ref"
              maxLength={40}
              value={reference}
              onChange={(ev) => setReference(ev.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("confirmRefund")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Add or edit an EOI (lead page and the board) -------------------------------------------------

export type EoiProject = {
  id: string;
  name: string;
  eoiTokenPaise: bigint | null;
  bhkOptions: number[];
  towers: { id: string; name: string }[];
};

export function EoiFormDialog({
  mode,
  projects,
  today,
  onOpenChange,
  onSaved,
}: {
  mode: { kind: "add"; leadId: string } | { kind: "edit"; eoi: EoiRow };
  projects: EoiProject[];
  today: string;
  onOpenChange: (o: boolean) => void;
  onSaved?: (label: string) => void;
}) {
  const t = useTranslations("eoi.form");
  const tf = useTranslations("eoi.floorBands");
  const tm = useTranslations("bookings.modes");
  const te = useTranslations("eoi");
  const { run, pending, error, fieldErr } = useRun();
  const e = mode.kind === "edit" ? mode.eoi : null;
  const [projectId, setProjectId] = useState(e?.projectId ?? projects[0]?.id ?? "");
  const project = projects.find((p) => p.id === projectId);
  const [f, setF] = useState({
    token: typedAmount(e?.tokenPaise ?? projects[0]?.eoiTokenPaise ?? null),
    paidOn: e?.paidOn ?? today,
    mode: (e?.mode ?? "cheque") as (typeof PAYMENT_MODES)[number],
    reference: e?.reference ?? "",
    bhk: e?.bhk ?? ([] as number[]),
    towerId: e?.towerId ?? "",
    floorBand: (e?.floorBand ?? "any") as FloorBand,
    budgetMax: typedAmount(e?.budgetMaxPaise ?? null),
    notes: e?.notes ?? "",
  });
  const body = {
    token: f.token,
    paidOn: f.paidOn,
    mode: f.mode,
    reference: f.reference,
    bhk: f.bhk,
    towerId: f.towerId || null,
    floorBand: f.floorBand,
    budgetMax: f.budgetMax,
    notes: f.notes,
  };
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={e ? t("editTitle", { queue: e.label }) : t("addTitle")}>
        <form
          className="space-y-4"
          data-testid="eoi-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (mode.kind === "edit")
              run(
                () => updateEoiAction({ eoiId: mode.eoi.id, ...body }),
                () => onOpenChange(false),
              );
            else
              run(
                async () => {
                  const r = await recordEoiAction({ leadId: mode.leadId, projectId, ...body });
                  if (r.ok) onSaved?.(r.data.label);
                  return r;
                },
                () => onOpenChange(false),
              );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {mode.kind === "add" ? (
            <Field label={t("project")} htmlFor="eoi-project" error={fieldErr("projectId")}>
              <Select
                id="eoi-project"
                value={projectId}
                onChange={(ev) => {
                  const p = projects.find((x) => x.id === ev.target.value);
                  setProjectId(ev.target.value);
                  setF({
                    ...f,
                    token: f.token || typedAmount(p?.eoiTokenPaise ?? null),
                    bhk: [],
                    towerId: "",
                  });
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("token")} htmlFor="eoi-amt" error={fieldErr("token")}>
              <Input
                id="eoi-amt"
                required
                inputMode="decimal"
                value={f.token}
                onChange={(ev) => setF({ ...f, token: ev.target.value })}
              />
            </Field>
            <Field label={t("paidOn")} htmlFor="eoi-paid" error={fieldErr("paidOn")}>
              <Input
                id="eoi-paid"
                type="date"
                required
                max={today}
                value={f.paidOn}
                onChange={(ev) => setF({ ...f, paidOn: ev.target.value })}
              />
            </Field>
            <Field label={t("mode")} htmlFor="eoi-mode">
              <Select
                id="eoi-mode"
                value={f.mode}
                onChange={(ev) =>
                  setF({ ...f, mode: ev.target.value as (typeof PAYMENT_MODES)[number] })
                }
              >
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {tm(m)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={te("reference")} htmlFor="eoi-ref" error={fieldErr("reference")}>
            <Input
              id="eoi-ref"
              maxLength={40}
              value={f.reference}
              onChange={(ev) => setF({ ...f, reference: ev.target.value })}
            />
          </Field>
          {project?.bhkOptions.length ? (
            <fieldset>
              <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("bhk")}</legend>
              <div className="flex flex-wrap gap-2">
                {project.bhkOptions.map((n) => {
                  const on = f.bhk.includes(n);
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setF({ ...f, bhk: on ? f.bhk.filter((x) => x !== n) : [...f.bhk, n] })
                      }
                      className={cn(
                        "focus-visible:ring-brand-600 h-10 min-w-16 rounded-full border px-4 text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none",
                        on
                          ? "bg-brand-900 border-brand-900 text-white"
                          : "border-line text-ink-soft bg-white",
                      )}
                    >
                      {formatBhk([n])}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("tower")} htmlFor="eoi-tower" error={fieldErr("towerId")}>
              <Select
                id="eoi-tower"
                value={f.towerId}
                onChange={(ev) => setF({ ...f, towerId: ev.target.value })}
              >
                <option value="">{t("anyTower")}</option>
                {(project?.towers ?? []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("floor")} htmlFor="eoi-floor">
              <Select
                id="eoi-floor"
                value={f.floorBand}
                onChange={(ev) => setF({ ...f, floorBand: ev.target.value as FloorBand })}
              >
                {FLOOR_BANDS.map((b) => (
                  <option key={b} value={b}>
                    {tf(b)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t("budget")}
              htmlFor="eoi-budget"
              hint={t("budgetHint")}
              error={fieldErr("budgetMax")}
            >
              <Input
                id="eoi-budget"
                inputMode="decimal"
                value={f.budgetMax}
                onChange={(ev) => setF({ ...f, budgetMax: ev.target.value })}
              />
            </Field>
          </div>
          <Field label={t("notes")} htmlFor="eoi-notes" error={fieldErr("notes")}>
            <Textarea
              id="eoi-notes"
              maxLength={1000}
              value={f.notes}
              onChange={(ev) => setF({ ...f, notes: ev.target.value })}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending} disabled={!projectId}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- The lead page's EOI card ---------------------------------------------------------------------

export function LeadEoisCard({
  leadId,
  d,
  today,
}: {
  leadId: string;
  d: LeadEoisData;
  today: string;
}) {
  const t = useTranslations("eoi.lead");
  const tf = useTranslations("eoi.form");
  const te = useTranslations("eoi");
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  if (!d.rows.length && !(d.can.record && d.projects.length)) return null;
  return (
    <Card className="space-y-3 p-5" data-testid="lead-eois">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold">
          <Ticket className="text-brand-600 size-4" aria-hidden /> {t("title")}
        </h2>
        {d.can.record && d.projects.length ? (
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
            {t("add")}
          </Button>
        ) : null}
      </div>
      {saved ? <Alert tone="success">{tf("queueGiven", { queue: saved })}</Alert> : null}
      {d.rows.length ? (
        <ul className="divide-line divide-y">
          {d.rows.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-ink text-[14px] font-medium">
                  {t("queueIn", { queue: r.label, project: r.projectName })}
                </p>
                <p className="text-ink-muted text-[12px]">
                  {formatINR(r.tokenPaise)} · {formatDate(r.paidOn)}
                </p>
                <a
                  href={`/api/eois/${r.id}/pdf`}
                  target="_blank"
                  rel="noopener"
                  className="text-brand-800 inline-flex min-h-8 items-center gap-1 text-[12px] font-medium hover:underline"
                >
                  <FileText className="size-3.5" aria-hidden /> {te("receipt")}
                </a>
              </div>
              <EoiStatusChip status={r.status} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-muted text-[13px]">{t("none")}</p>
      )}
      {adding ? (
        <EoiFormDialog
          mode={{ kind: "add", leadId }}
          projects={d.projects}
          today={today}
          onOpenChange={(o) => !o && setAdding(false)}
          onSaved={setSaved}
        />
      ) : null}
    </Card>
  );
}
