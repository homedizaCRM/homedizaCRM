"use client";
import { Handshake, LayoutGrid, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { formatDate, formatINR, formatINRFull } from "@/lib/format";
import { daysUntil } from "@/lib/leases";
import {
  MANDATE_ENDING_DAYS,
  progressPct,
  type CommissionSlab,
  type MandateKind,
  type MandatePhase,
} from "@/lib/mandates";
import { formatBps } from "@/lib/pricing";
import {
  createMandateAction,
  deleteMandateAction,
  setMandateUnitsAction,
  updateMandateAction,
} from "@/server/actions/mandates";
import type { MandateDetail, MandateList as MandateListData } from "@/server/queries/mandates";
import { typedAmount } from "./dialogs";

// ---- Small pieces ----------------------------------------------------------------------------------

/** Progress towards a target: a thin brand bar with the numbers beside it. */
export function TargetBar({
  label,
  done,
  target,
  format = (n) => String(n),
}: {
  label: string;
  done: number | bigint;
  target: number | bigint | null;
  format?: (n: number | bigint) => string;
}) {
  const t = useTranslations("mandates");
  const pct = target ? progressPct(Number(done), Number(target)) : null;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className="text-ink-muted">{label}</span>
        <span className="text-ink whitespace-nowrap">
          {target
            ? t("ofTarget", { done: format(done), target: format(target) })
            : t("noTarget", { done: format(done) })}
        </span>
      </div>
      {pct !== null ? (
        <div
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(pct, 100)}
          aria-valuetext={t("pct", { pct })}
          className="bg-brand-100 mt-1.5 h-2 overflow-hidden rounded-full"
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none",
              pct >= 100 ? "bg-brand-500" : "bg-brand-700",
            )}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Running, starting later or over; amber in the last month. */
export function MandatePhaseChip({
  phase,
  endsOn,
  today,
}: {
  phase: MandatePhase;
  endsOn: string;
  today: string;
}) {
  const t = useTranslations("mandates");
  const days = daysUntil(today, endsOn);
  if (phase === "active" && days <= MANDATE_ENDING_DAYS)
    return (
      <StatusChip tone="amber">{days === 0 ? t("endsToday") : t("endsIn", { days })}</StatusChip>
    );
  const tone: Record<MandatePhase, ChipTone> = {
    active: "emerald",
    upcoming: "sky",
    ended: "neutral",
  };
  return <StatusChip tone={tone[phase]}>{t(`phase.${phase}`)}</StatusChip>;
}

/** The project page's note that a mandate covers it. */
export function MandateNote({
  m,
}: {
  m: { id: string; kind: MandateKind; endsOn: string; developerName: string };
}) {
  const t = useTranslations("mandates");
  return (
    <Link
      href={`/inventory/mandates/${m.id}`}
      className="focus-visible:ring-brand-600 inline-flex rounded-full focus-visible:ring-2 focus-visible:outline-none"
    >
      <StatusChip tone="violet" dot={false}>
        <Handshake className="size-3.5" aria-hidden />
        {t("note", {
          kind: t(`kind.${m.kind}`),
          developer: m.developerName,
          date: formatDate(m.endsOn),
        })}
      </StatusChip>
    </Link>
  );
}

const slabText = (slabs: CommissionSlab[], t: (k: string, v?: Record<string, string>) => string) =>
  slabs.length
    ? slabs
        .map((s, i) =>
          t(i === slabs.length - 1 ? "slabFromOn" : "slabFromTo", {
            from: String(s.fromUnit),
            to: String((slabs[i + 1]?.fromUnit ?? 0) - 1),
            rate: formatBps(s.bps),
          }),
        )
        .join(" · ")
    : t("noSlabs");

// ---- Form ------------------------------------------------------------------------------------------

type Option = { id: string; name: string };
type ProjectOption = Option & { developerId: string | null };
type SlabRow = { fromUnit: string; percent: string };
type Form = {
  projectId: string;
  developerId: string;
  kind: MandateKind;
  startsOn: string;
  endsOn: string;
  targetUnits: string;
  targetValue: string;
  slabs: SlabRow[];
  notes: string;
};
export type MandateEditable = {
  id: string;
  projectId: string;
  developerId: string;
  kind: MandateKind;
  startsOn: string;
  endsOn: string;
  targetUnits: number | null;
  targetValuePaise: bigint | null;
  commissionSlabs: CommissionSlab[];
  notes?: string | null;
};

function MandateDialog({
  m,
  projects,
  developers,
  onClose,
}: {
  m?: MandateEditable;
  projects: ProjectOption[];
  developers: Option[];
  onClose: () => void;
}) {
  const t = useTranslations("mandates.form");
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<Form>(() => ({
    projectId: m?.projectId ?? "",
    developerId: m?.developerId ?? "",
    kind: m?.kind ?? "non_exclusive",
    startsOn: m?.startsOn ?? "",
    endsOn: m?.endsOn ?? "",
    targetUnits: m?.targetUnits ? String(m.targetUnits) : "",
    targetValue: typedAmount(m?.targetValuePaise),
    slabs: m?.commissionSlabs.length
      ? m.commissionSlabs.map((s) => ({
          fromUnit: String(s.fromUnit),
          percent: String(s.bps / 100),
        }))
      : [{ fromUnit: "1", percent: "" }],
    notes: m?.notes ?? "",
  }));
  const set = (p: Partial<Form>) => setD((x) => ({ ...x, ...p }));
  const setSlab = (i: number, p: Partial<SlabRow>) =>
    set({ slabs: d.slabs.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  const pickProject = (id: string) => {
    const dev = projects.find((p) => p.id === id)?.developerId;
    set({ projectId: id, ...(dev ? { developerId: dev } : {}) });
  };
  const payload = () => ({
    projectId: d.projectId,
    developerId: d.developerId || null,
    kind: d.kind,
    startsOn: d.startsOn,
    endsOn: d.endsOn,
    targetUnits: d.targetUnits,
    targetValue: d.targetValue,
    commissionSlabs: d.slabs
      .filter((s) => s.percent.trim())
      .map((s) => ({ fromUnit: Number(s.fromUnit) || 1, percent: s.percent })),
    notes: d.notes,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={m ? t("editTitle") : t("title")}
        description={t("body")}
        className="sm:max-w-2xl"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = m
                ? await updateMandateAction({ id: m.id, ...payload() })
                : await createMandateAction(payload());
              if (r.ok && !m) router.push(`/inventory/mandates/${r.data.id}`);
              return r;
            }, onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("project")} htmlFor="md-project" error={fieldErr("projectId")}>
              <Select
                id="md-project"
                value={d.projectId}
                onChange={(e) => pickProject(e.target.value)}
                required
              >
                <option value="">{t("pickProject")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("developer")} htmlFor="md-dev" error={fieldErr("developerId")}>
              <Select
                id="md-dev"
                value={d.developerId}
                onChange={(e) => set({ developerId: e.target.value })}
              >
                <option value="">{t("projectDeveloper")}</option>
                {developers.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("kind")} htmlFor="md-kind">
              <Select
                id="md-kind"
                value={d.kind}
                onChange={(e) =>
                  set({ kind: e.target.value === "exclusive" ? "exclusive" : "non_exclusive" })
                }
              >
                <option value="non_exclusive">{t("nonExclusive")}</option>
                <option value="exclusive">{t("exclusive")}</option>
              </Select>
            </Field>
            <div className="hidden sm:block" />
            <Field label={t("startsOn")} htmlFor="md-start" error={fieldErr("startsOn")}>
              <Input
                id="md-start"
                type="date"
                value={d.startsOn}
                onChange={(e) => set({ startsOn: e.target.value })}
                required
              />
            </Field>
            <Field label={t("endsOn")} htmlFor="md-end" error={fieldErr("endsOn")}>
              <Input
                id="md-end"
                type="date"
                value={d.endsOn}
                min={d.startsOn || undefined}
                onChange={(e) => set({ endsOn: e.target.value })}
                required
              />
            </Field>
            <Field
              label={t("targetUnits")}
              htmlFor="md-tu"
              error={fieldErr("targetUnits")}
              hint={t("optional")}
            >
              <Input
                id="md-tu"
                inputMode="numeric"
                value={d.targetUnits}
                onChange={(e) => set({ targetUnits: e.target.value })}
              />
            </Field>
            <Field
              label={t("targetValue")}
              htmlFor="md-tv"
              error={fieldErr("targetValue")}
              hint={t("targetValueHint")}
            >
              <Input
                id="md-tv"
                value={d.targetValue}
                onChange={(e) => set({ targetValue: e.target.value })}
              />
            </Field>
          </div>
          <fieldset className="glass-inset rounded-2xl p-3">
            <legend className="text-ink px-1 text-[13px] font-medium">{t("slabs")}</legend>
            <p className="text-ink-muted mb-2 text-[12px]">{t("slabsHint")}</p>
            {fieldErr("commissionSlabs") ? (
              <p className="mb-2 text-[12px] text-rose-700">{fieldErr("commissionSlabs")}</p>
            ) : null}
            <ul className="space-y-2">
              {d.slabs.map((s, i) => (
                <li key={i} className="flex items-end gap-2">
                  <Field label={t("fromUnit")} htmlFor={`md-sf-${i}`} className="w-28">
                    <Input
                      id={`md-sf-${i}`}
                      inputMode="numeric"
                      value={s.fromUnit}
                      readOnly={i === 0}
                      onChange={(e) => setSlab(i, { fromUnit: e.target.value })}
                    />
                  </Field>
                  <Field label={t("rate")} htmlFor={`md-sr-${i}`} className="w-28">
                    <Input
                      id={`md-sr-${i}`}
                      inputMode="decimal"
                      placeholder="2"
                      value={s.percent}
                      onChange={(e) => setSlab(i, { percent: e.target.value })}
                    />
                  </Field>
                  {i > 0 ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t("removeSlab")}
                      onClick={() => set({ slabs: d.slabs.filter((_, j) => j !== i) })}
                    >
                      <X aria-hidden />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            {d.slabs.length < 10 ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="mt-2"
                onClick={() => {
                  const last = Number(d.slabs.at(-1)?.fromUnit) || 1;
                  set({ slabs: [...d.slabs, { fromUnit: String(last + 5), percent: "" }] });
                }}
              >
                <Plus aria-hidden /> {t("addSlab")}
              </Button>
            ) : null}
          </fieldset>
          <Field label={t("notes")} htmlFor="md-notes" error={fieldErr("notes")}>
            <Textarea
              id="md-notes"
              rows={2}
              maxLength={1000}
              value={d.notes}
              onChange={(e) => set({ notes: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              <Handshake aria-hidden /> {t("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddMandateButton({
  projects,
  developers,
}: {
  projects: ProjectOption[];
  developers: Option[];
}) {
  const t = useTranslations("mandates");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden /> {t("add")}
      </Button>
      {open ? (
        <MandateDialog projects={projects} developers={developers} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

// ---- Mandates tab ----------------------------------------------------------------------------------

const VIEWS = ["active", "upcoming", "ended", "all"] as const;

export function MandateList({ d }: { d: MandateListData }) {
  const t = useTranslations("mandates");
  const kpis = [
    { label: t("kpi.active"), value: String(d.kpis.active) },
    { label: t("kpi.ending", { days: MANDATE_ENDING_DAYS }), value: String(d.kpis.endingSoon) },
    {
      label: t("kpi.sold"),
      value: d.kpis.targetUnits
        ? t("ofTarget", { done: d.kpis.soldUnits, target: d.kpis.targetUnits })
        : String(d.kpis.soldUnits),
    },
    { label: t("kpi.brokerage"), value: formatINR(d.kpis.commissionPaise) },
  ];
  const title = (m: MandateListData["rows"][number]) => (
    <>
      <Link
        href={`/inventory/mandates/${m.id}`}
        className="tap-area text-brand-900 font-medium hover:underline"
      >
        {m.projectName}
      </Link>
      <p className="text-ink-muted text-[12px]">
        {m.developerName} · {t(`kind.${m.kind}`)}
      </p>
    </>
  );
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t("views")} className="flex flex-wrap gap-2">
          {VIEWS.map((v) => (
            <Link
              key={v}
              href={
                v === "active" ? "/inventory?tab=mandates" : `/inventory?tab=mandates&view=${v}`
              }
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
        {d.can.manage ? (
          <AddMandateButton projects={d.projectOptions} developers={d.developerOptions} />
        ) : null}
      </div>
      {!d.rows.length ? (
        <EmptyState icon={Handshake} title={t("emptyTitle")} body={t(`empty.${d.view}`)} />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH>{t("cols.project")}</TH>
                  <TH>{t("cols.period")}</TH>
                  <TH className="w-56">{t("cols.units")}</TH>
                  <TH className="w-56">{t("cols.value")}</TH>
                  <TH>{t("cols.rate")}</TH>
                  <TH>{t("cols.status")}</TH>
                </TR>
              </THead>
              <TBody>
                {d.rows.map((m) => (
                  <TR key={m.id} data-testid="mandate-row">
                    <TD>{title(m)}</TD>
                    <TD className="text-ink-soft text-[13px] whitespace-nowrap">
                      {formatDate(m.startsOn)} – {formatDate(m.endsOn)}
                    </TD>
                    <TD>
                      <TargetBar label={t("unitsSold")} done={m.soldUnits} target={m.targetUnits} />
                    </TD>
                    <TD>
                      <TargetBar
                        label={t("valueSold")}
                        done={m.soldValuePaise}
                        target={m.targetValuePaise}
                        format={(n) => formatINR(BigInt(n))}
                      />
                    </TD>
                    <TD className="text-[13px] whitespace-nowrap">
                      {m.nextBps !== null ? formatBps(m.nextBps) : "—"}
                    </TD>
                    <TD>
                      <MandatePhaseChip phase={m.phase} endsOn={m.endsOn} today={d.today} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="grid gap-3 md:hidden">
            {d.rows.map((m) => (
              <li key={m.id} className="glass-shine space-y-3 rounded-[var(--radius-card)] p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">{title(m)}</div>
                  <MandatePhaseChip phase={m.phase} endsOn={m.endsOn} today={d.today} />
                </div>
                <p className="text-ink-muted text-[12px]">
                  {formatDate(m.startsOn)} – {formatDate(m.endsOn)}
                </p>
                <TargetBar label={t("unitsSold")} done={m.soldUnits} target={m.targetUnits} />
                <TargetBar
                  label={t("valueSold")}
                  done={m.soldValuePaise}
                  target={m.targetValuePaise}
                  format={(n) => formatINR(BigInt(n))}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ---- Mandate page ----------------------------------------------------------------------------------

export function MandateView({ d }: { d: MandateDetail }) {
  const t = useTranslations("mandates");
  const router = useRouter();
  const m = d.mandate;
  const [open, setOpen] = useState<"edit" | "units" | "delete" | null>(null);
  const today = d.today;
  const facts: [string, React.ReactNode][] = [
    [t("detail.developer"), m.developerName],
    [t("detail.kind"), t(`kind.${m.kind}`)],
    [t("detail.period"), `${formatDate(m.startsOn)} – ${formatDate(m.endsOn)}`],
    [t("detail.slabs"), slabText(m.commissionSlabs, t)],
    [t("detail.block"), t("blockCount", { n: d.block.length })],
  ];
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ink-muted text-[12px]">{t("eyebrow")}</p>
          <h1 className="text-ink text-2xl font-semibold tracking-tight">
            <Link href={`/inventory/projects/${m.projectId}`} className="tap-area hover:underline">
              {m.projectName}
            </Link>
          </h1>
          <div className="mt-1.5">
            <MandatePhaseChip phase={m.phase} endsOn={m.endsOn} today={today} />
          </div>
        </div>
        {d.can.manage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setOpen("units")}>
              <LayoutGrid aria-hidden /> {t("chooseUnits")}
            </Button>
            <Button variant="secondary" onClick={() => setOpen("edit")}>
              <Pencil aria-hidden /> {t("edit")}
            </Button>
            <Button variant="ghost" onClick={() => setOpen("delete")}>
              <Trash2 aria-hidden /> {t("delete")}
            </Button>
          </div>
        ) : null}
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="space-y-4 p-5 lg:col-span-2">
          <h2 className="text-ink text-xl font-semibold tracking-tight">{t("progress")}</h2>
          <TargetBar label={t("unitsSold")} done={d.progress.units} target={m.targetUnits} />
          <TargetBar
            label={t("valueSold")}
            done={d.progress.valuePaise}
            target={m.targetValuePaise}
            format={(n) => formatINR(BigInt(n))}
          />
          <dl className="grid grid-cols-2 gap-3 pt-1 sm:grid-cols-3">
            <div>
              <dt className="text-ink-muted text-[12px]">{t("brokerage")}</dt>
              <dd className="text-brand-900 text-kpi font-semibold">
                {formatINR(d.progress.commissionPaise)}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted text-[12px]">{t("nextRate")}</dt>
              <dd className="text-brand-900 text-kpi font-semibold">
                {m.nextBps !== null && m.phase !== "ended" ? formatBps(m.nextBps) : "—"}
              </dd>
            </div>
          </dl>
        </Card>
        <Card className="p-5">
          <dl className="divide-line divide-y">
            {facts.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[7rem_1fr] gap-3 py-2 text-[14px]">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="text-ink min-w-0 break-words">{v}</dd>
              </div>
            ))}
          </dl>
          {d.notes ? (
            <p className="text-ink-soft mt-3 text-[13px] whitespace-pre-line">{d.notes}</p>
          ) : null}
        </Card>
      </div>

      <section className="space-y-3">
        <h2 className="text-ink text-xl font-semibold tracking-tight">{t("soldTitle")}</h2>
        {!d.sold.length ? (
          <p className="text-ink-muted text-[14px]">{t("soldEmpty")}</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>#</TH>
                <TH>{t("cols.unit")}</TH>
                <TH>{t("cols.bookedOn")}</TH>
                <TH>{t("cols.agreement")}</TH>
                <TH>{t("cols.saleRate")}</TH>
                <TH>{t("cols.brokerage")}</TH>
              </TR>
            </THead>
            <TBody>
              {d.sold.map((s) => (
                <TR key={s.id} data-testid="mandate-sale">
                  <TD className="text-ink-muted">{s.nth}</TD>
                  <TD className="whitespace-nowrap">
                    {d.can.bookings ? (
                      <Link
                        href={`/bookings/${s.id}`}
                        className="tap-area text-brand-900 hover:underline"
                      >
                        {s.unitNumber ?? t("noUnit")}
                      </Link>
                    ) : (
                      (s.unitNumber ?? t("noUnit"))
                    )}
                    {s.inBlock ? (
                      <span className="text-ink-muted ml-1.5 text-[12px]">{t("fromBlock")}</span>
                    ) : null}
                  </TD>
                  <TD className="whitespace-nowrap">{formatDate(s.bookedOn)}</TD>
                  <TD className="whitespace-nowrap">{formatINRFull(s.agreementValuePaise)}</TD>
                  <TD>{formatBps(s.commissionBps)}</TD>
                  <TD className="text-brand-900 font-medium whitespace-nowrap">
                    {formatINRFull(s.commissionPaise)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-ink text-xl font-semibold tracking-tight">{t("blockTitle")}</h2>
        {!d.block.length ? (
          <p className="text-ink-muted text-[14px]">{t("blockEmpty")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2" aria-label={t("blockTitle")}>
            {d.block.map((u) => (
              <li key={u.id}>
                <Link
                  href={`/inventory/units/${u.id}`}
                  className="glass-inset focus-visible:ring-brand-600 inline-flex h-10 items-center gap-2 rounded-xl px-3 text-[13px] focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span className="text-ink font-medium">{u.unitNumber}</span>
                  <StatusChip status={u.status}>{t(`unitStatus.${u.status}`)}</StatusChip>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {open === "edit" ? (
        <MandateDialog
          m={{ ...m, notes: d.notes }}
          projects={d.projectOptions}
          developers={d.developerOptions}
          onClose={() => setOpen(null)}
        />
      ) : open === "units" ? (
        <BlockDialog d={d} onClose={() => setOpen(null)} />
      ) : open === "delete" ? (
        <DeleteDialog
          id={m.id}
          onClose={() => setOpen(null)}
          onDone={() => router.push("/inventory?tab=mandates")}
        />
      ) : null}
    </div>
  );
}

function BlockDialog({ d, onClose }: { d: MandateDetail; onClose: () => void }) {
  const t = useTranslations("mandates");
  const { run, pending, error } = useRun();
  const [picked, setPicked] = useState(
    () => new Set(d.unitOptions.filter((u) => u.inBlock).map((u) => u.id)),
  );
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const towers = [...new Set(d.unitOptions.map((u) => u.towerName ?? ""))];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t("blockDialog")} description={t("blockBody")} className="sm:max-w-2xl">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => setMandateUnitsAction({ mandateId: d.mandate.id, unitIds: [...picked] }),
              onClose,
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {!d.unitOptions.length ? (
            <p className="text-ink-muted text-[14px]">{t("noUnitsToPick")}</p>
          ) : (
            <div className="max-h-[50vh] space-y-3 overflow-y-auto pr-1">
              {towers.map((tw) => (
                <fieldset key={tw}>
                  <legend className="text-ink-muted mb-1.5 text-[12px] font-medium">
                    {tw ? t("tower", { name: tw }) : t("noTower")}
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {d.unitOptions
                      .filter((u) => (u.towerName ?? "") === tw)
                      .map((u) => (
                        <label
                          key={u.id}
                          className={cn(
                            "focus-within:ring-brand-600 inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border px-3 text-[13px] focus-within:ring-2",
                            picked.has(u.id)
                              ? "border-brand-600 bg-brand-50 text-brand-900"
                              : "text-ink-soft border-line bg-white",
                          )}
                        >
                          <input
                            type="checkbox"
                            className="accent-brand-700 size-4"
                            checked={picked.has(u.id)}
                            onChange={() => toggle(u.id)}
                          />
                          {u.unitNumber}
                          {u.status !== "available" ? (
                            <span className="text-ink-muted text-[11px]">
                              {t(`unitStatus.${u.status}`)}
                            </span>
                          ) : null}
                        </label>
                      ))}
                  </div>
                </fieldset>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-muted text-[13px]">
              {t("blockCount", { n: picked.size })}
            </span>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t("form.cancel")}
              </Button>
              <Button type="submit" disabled={pending}>
                {t("saveBlock")}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  id,
  onClose,
  onDone,
}: {
  id: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("mandates");
  const { run, pending, error } = useRun();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t("deleteTitle")} description={t("deleteBody")}>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button
            variant="danger"
            disabled={pending}
            onClick={() => run(() => deleteMandateAction({ id }), onDone)}
          >
            <Trash2 aria-hidden /> {t("delete")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
