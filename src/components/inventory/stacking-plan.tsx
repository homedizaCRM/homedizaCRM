"use client";
import {
  Check,
  Clock,
  FileText,
  Handshake,
  Pencil,
  Plus,
  Sparkles,
  SquareCheck,
  Trash2,
  Upload,
  UserRound,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { StatusChip, STATUS_TONE } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { ShareDialog } from "@/components/matching/lead-matches";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/misc";
import {
  deleteTowerAction,
  deleteUnitAction,
  releaseUnitAction,
  setUnitStatusAction,
} from "@/server/actions/inventory";
import type { LeadFit } from "@/server/actions/plan";
import type { ProjectDetail } from "@/server/queries/inventory";
import { cn } from "@/lib/cn";
import {
  formatArea,
  formatDate,
  formatDateTime,
  formatINR,
  formatINRFull,
  formatPerSqft,
  formatRent,
  perSqft,
} from "@/lib/format";
import { UNIT_STATUSES, type UnitStatus } from "@/lib/inventory-options";
import type { SheetInput } from "@/lib/pricing";
import {
  HoldDialog,
  PriceBreakdownList,
  TowerDialog,
  typedAmount,
  UnitDialog,
  UnitImportDialog,
  emptyUnit,
  type UnitDraft,
} from "./dialogs";
import {
  FitBanner,
  holdLeft,
  LeadFitDialog,
  MapFiltersBar,
  NO_FILTERS,
  filtersOn,
  passesFilters,
  SelectionBar,
  type MapFilters,
} from "./tower-map";

export type Unit = Omit<ProjectDetail["units"][number], "listingKind"> & {
  listingKind: "primary" | "resale" | "rental";
};
type Tower = ProjectDetail["towers"][number];

/** Cell colours follow the status chip tones (emerald available, amber hold, violet booked…). */
const CELL: Record<string, string> = {
  emerald:
    "from-emerald-50 to-emerald-100 border-emerald-200 text-emerald-900 hover:border-emerald-400",
  amber: "from-amber-50 to-amber-100 border-amber-200 text-amber-900 hover:border-amber-400",
  violet: "from-violet-50 to-violet-100 border-violet-200 text-violet-900 hover:border-violet-400",
  rose: "from-rose-50 to-rose-100 border-rose-200 text-rose-900 hover:border-rose-400",
  neutral: "from-gray-50 to-gray-100 border-line text-ink-soft hover:border-gray-400",
};
export const cellTone = (s: UnitStatus) =>
  s === "blocked" ? CELL.neutral : (CELL[STATUS_TONE[s] ?? "neutral"] ?? CELL.neutral);

export function unitDraft(u: Unit, projectId: string): UnitDraft {
  return emptyUnit({
    id: u.id,
    listingKind: u.listingKind,
    projectId: u.projectId ?? projectId,
    towerId: u.towerId ?? "",
    unitNumber: u.unitNumber,
    floor: u.floor?.toString() ?? "",
    bhk: u.bhk?.toString() ?? "",
    propertyType: u.propertyType,
    carpetSqft: u.carpetSqft?.toString() ?? "",
    superSqft: u.superSqft?.toString() ?? "",
    facing: u.facing ?? "",
    price: typedAmount(u.pricePaise),
    society: u.society ?? "",
    locality: u.locality ?? "",
    city: u.city ?? "",
    ageYears: u.ageYears?.toString() ?? "",
    parkings: u.parkings?.toString() ?? "",
    notes: u.notes ?? "",
    rent: typedAmount(u.rentPaise),
    deposit: typedAmount(u.depositPaise),
    maintenance: typedAmount(u.maintenancePaise),
    furnishing: u.furnishing ?? "",
    availableFrom: u.availableFrom ?? "",
  });
}

type Group = { key: string; tower: Tower | null; units: Unit[] };

/** Units of one group by floor, top floor first; a tower lists every floor, loose units only used ones. */
function floorRows(group: Group, top?: number, bottom?: number) {
  const byFloor = new Map<number, Unit[]>();
  for (const u of group.units) {
    const f = u.floor ?? 0;
    byFloor.set(f, [...(byFloor.get(f) ?? []), u]);
  }
  const hi = top ?? Math.max(group.tower?.totalFloors ?? 0, ...byFloor.keys());
  // Ground floors are usually parking, so a tower starts at floor 1 unless a unit sits lower.
  const lo = bottom ?? Math.min(1, ...byFloor.keys());
  const rows: { floor: number; units: Unit[] }[] = [];
  for (let f = hi; f >= lo; f--) {
    const us = (byFloor.get(f) ?? []).sort((a, b) =>
      a.unitNumber.localeCompare(b.unitNumber, "en", { numeric: true }),
    );
    if (us.length || group.tower || top !== undefined) rows.push({ floor: f, units: us });
  }
  return rows;
}

const REFRESH_MS = 30_000;
const subscribeMinute = (cb: () => void) => {
  const id = setInterval(cb, 60_000);
  return () => clearInterval(id);
};
/** The current minute: stable between ticks, as useSyncExternalStore needs. */
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;

export function StackingPlan({ d, sheet }: { d: ProjectDetail; sheet: SheetInput | null }) {
  const t = useTranslations("inventory");
  const tt = useTranslations("inventory.towers");
  const tp = useTranslations("inventory.plan");
  const tm = useTranslations("inventory.map");
  const router = useRouter();
  const { run, error } = useRun();
  const groups = useMemo(() => {
    const list: Group[] = d.towers.map((tw) => ({
      key: tw.id,
      tower: tw,
      units: d.units.filter((u) => u.towerId === tw.id),
    }));
    const loose = d.units.filter((u) => !u.towerId);
    if (loose.length) list.push({ key: "none", tower: null, units: loose });
    return list;
  }, [d.towers, d.units]);
  const [active, setActive] = useState(groups[0]?.key ?? "");
  const all = active === "all" && groups.length > 1;
  const group = all ? undefined : (groups.find((g) => g.key === active) ?? groups[0]);
  const [open, setOpen] = useState<Unit | null>(null);
  const [dialog, setDialog] = useState<"tower" | "editTower" | "unit" | "import" | null>(null);
  const [filters, setFilters] = useState<MapFilters>(NO_FILTERS);
  const [fit, setFit] = useState<LeadFit | null>(null);
  const [picking, setPicking] = useState<"fit" | "share" | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [sharing, setSharing] = useState(false);
  const manage = d.can.manage;
  const busy = Boolean(open || dialog || picking || sharing);

  // Holds count down on the map; the server renders no clock, so server and browser agree.
  const now = useSyncExternalStore(subscribeMinute, minuteNow, () => null);
  // Other agents hold and book flats too: refresh while the page is in view and nothing is open.
  useEffect(() => {
    if (busy) return;
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const id = setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [busy, router]);

  const fitScore = useMemo(
    () => new Map((fit?.fits ?? []).map((f) => [f.id, f.score] as const)),
    [fit],
  );
  const fitOn = Boolean(fit && !fit.needsCriteria);
  const dimmed = (u: Unit) =>
    (filtersOn(filters) && !passesFilters(u, filters)) || (fitOn && !fitScore.has(u.id));
  const shown = d.units.filter((u) => fitScore.has(u.id) && !dimmed(u)).length;

  const floors = useMemo(() => (group ? floorRows(group) : []), [group]);
  const allRows = useMemo(() => {
    if (!all) return [];
    const per = groups.map((g) => floorRows(g));
    const top = Math.max(...per.flatMap((r) => r.map((x) => x.floor)));
    const bottom = Math.min(...per.flatMap((r) => r.map((x) => x.floor)));
    const cols = groups.map(
      (g) => new Map(floorRows(g, top, bottom).map((r) => [r.floor, r.units])),
    );
    const rows: { floor: number; cols: Unit[][] }[] = [];
    for (let f = top; f >= bottom; f--)
      rows.push({ floor: f, cols: cols.map((c) => c.get(f) ?? []) });
    return rows;
  }, [all, groups]);

  const toggle = (u: Unit) =>
    setSelected((s) => (s.includes(u.id) ? s.filter((x) => x !== u.id) : [...s, u.id]));
  const onCell = (u: Unit) => {
    if (!selecting) return setOpen(u);
    if (u.status === "available") toggle(u);
  };
  const stopSelecting = () => {
    setSelecting(false);
    setSelected([]);
  };
  const share = () => (fit?.share ? setSharing(true) : setPicking("share"));

  const cell = (u: Unit, compact = false) => (
    <PlanCell
      key={u.id}
      u={u}
      compact={compact}
      dim={dimmed(u)}
      score={fitScore.get(u.id) ?? null}
      selecting={selecting}
      selected={selected.includes(u.id)}
      left={holdLeft(u.holdUntil, now)}
      onClick={() => onCell(u)}
    />
  );

  return (
    <div className="space-y-4">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={tt("pick")}>
          {groups.map((g) => (
            <TabButton
              key={g.key}
              on={!all && g.key === group?.key}
              onClick={() => setActive(g.key)}
            >
              {g.tower ? g.tower.name : tt("noTower")}
              <span className="ml-1.5 opacity-70">{g.units.length}</span>
            </TabButton>
          ))}
          {groups.length > 1 ? (
            <TabButton on={all} onClick={() => setActive("all")}>
              {tm("allTowers")}
            </TabButton>
          ) : null}
        </div>
        {manage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setDialog("tower")}>
              <Plus aria-hidden /> {tt("add")}
            </Button>
            {group?.tower ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => setDialog("editTower")}>
                  <Pencil aria-hidden /> {tt("edit")}
                </Button>
                {group.units.length === 0 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-rose-700"
                    onClick={() =>
                      confirm(tt("deleteConfirm")) &&
                      run(() => deleteTowerAction({ towerId: group.tower!.id }))
                    }
                  >
                    <Trash2 aria-hidden /> {tt("delete")}
                  </Button>
                ) : null}
              </>
            ) : null}
            <Button variant="secondary" size="sm" onClick={() => setDialog("unit")}>
              <Plus aria-hidden /> {tp("addUnit")}
            </Button>
            <Button size="sm" onClick={() => setDialog("import")}>
              <Upload aria-hidden /> {tp("upload")}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2" aria-label={tp("legend")}>
        {UNIT_STATUSES.map((s) => (
          <StatusChip key={s} tone={s === "blocked" ? "neutral" : undefined} status={s}>
            {t(`unitStatus.${s}`)} · {d.counts[s] ?? 0}
          </StatusChip>
        ))}
      </div>

      {groups.length ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <MapFiltersBar units={d.units} value={filters} onChange={setFilters} />
          <div className="flex flex-wrap gap-2">
            {d.can.fit ? (
              <Button variant="secondary" size="sm" onClick={() => setPicking("fit")}>
                <Sparkles aria-hidden /> {tm("fit")}
              </Button>
            ) : null}
            {d.can.share && !selecting ? (
              <Button variant="secondary" size="sm" onClick={() => setSelecting(true)}>
                <SquareCheck aria-hidden /> {tm("select")}
              </Button>
            ) : null}
            {group?.tower ? (
              <a
                href={`/api/towers/${group.tower.id}/availability`}
                aria-label={tm("chartLabel", { tower: group.tower.name })}
                className="text-ink-soft hover:bg-brand-50 hover:text-brand-900 focus-visible:ring-brand-600 inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none"
              >
                <FileText className="size-4" aria-hidden /> {tm("chart")}
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      {fit ? <FitBanner fit={fit} shown={shown} onClear={() => setFit(null)} /> : null}

      {!groups.length ? (
        <p className="text-ink-muted glass-inset rounded-2xl p-5 text-[14px]">{tt("none")}</p>
      ) : all ? (
        <div className="border-line relative overflow-x-auto rounded-2xl border bg-white">
          <table className="w-full border-separate border-spacing-0 text-[13px]">
            <thead>
              <tr>
                <th scope="col" className="border-line sticky left-0 w-20 border-b bg-white">
                  <span className="sr-only">{tt("floors")}</span>
                </th>
                {groups.map((g) => (
                  <th
                    key={g.key}
                    scope="col"
                    className="border-line text-ink border-b border-l px-2 py-2 text-left text-[13px] font-semibold"
                  >
                    {g.tower ? g.tower.name : tt("noTower")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allRows.map((row) => (
                <tr key={row.floor} data-testid="plan-floor">
                  <FloorLabel floor={row.floor} />
                  {row.cols.map((us, i) => (
                    <td key={groups[i]!.key} className="border-line border-b border-l px-2 py-1.5">
                      <div className="flex gap-1.5">{us.map((u) => cell(u, true))}</div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="border-line relative overflow-x-auto rounded-2xl border bg-white">
          <table className="w-full border-separate border-spacing-0 text-[13px]">
            <tbody>
              {floors.map((row) => (
                <tr key={row.floor} data-testid="plan-floor">
                  <FloorLabel floor={row.floor} />
                  <td className="border-line border-b px-2 py-2">
                    {row.units.length ? (
                      <div className="flex gap-2">{row.units.map((u) => cell(u))}</div>
                    ) : (
                      <span className="text-ink-muted text-[12px]">{tp("emptyFloor")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selecting ? (
        <SelectionBar
          count={selected.length}
          leadName={fit?.lead.name ?? null}
          onShare={share}
          onCancel={stopSelecting}
        />
      ) : null}

      {open ? (
        <UnitSheet
          key={open.id}
          u={d.units.find((x) => x.id === open.id) ?? open}
          d={d}
          sheet={sheet}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {picking ? (
        <LeadFitDialog
          projectId={d.project.id}
          onClose={() => setPicking(null)}
          onFit={(f) => {
            setFit(f);
            if (picking === "share" && f.share) setSharing(true);
            setPicking(null);
          }}
        />
      ) : null}
      {sharing && fit?.share ? (
        <ShareDialog
          leadId={fit.lead.id}
          unitIds={selected}
          f={fit.share}
          onClose={(done) => {
            setSharing(false);
            if (done) stopSelecting();
          }}
        />
      ) : null}
      {dialog === "tower" ? (
        <TowerDialog open onOpenChange={(o) => !o && setDialog(null)} projectId={d.project.id} />
      ) : null}
      {dialog === "editTower" && group?.tower ? (
        <TowerDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          projectId={d.project.id}
          initial={{
            id: group.tower.id,
            name: group.tower.name,
            totalFloors: String(group.tower.totalFloors),
            possessionDate: group.tower.possessionDate ?? "",
          }}
        />
      ) : null}
      {dialog === "unit" ? (
        <UnitDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          towers={d.towers}
          initial={emptyUnit({
            projectId: d.project.id,
            towerId: group?.tower?.id ?? "",
            propertyType: d.project.propertyType,
          })}
        />
      ) : null}
      {dialog === "import" ? (
        <UnitImportDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          projectId={d.project.id}
        />
      ) : null}
    </div>
  );
}

function TabButton({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={cn(
        "focus-visible:ring-brand-600 h-10 rounded-full border px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
        on
          ? "border-brand-900 bg-brand-900 text-white"
          : "border-line text-ink-soft hover:border-brand-200 bg-white",
      )}
    >
      {children}
    </button>
  );
}

function FloorLabel({ floor }: { floor: number }) {
  const tt = useTranslations("inventory.towers");
  return (
    <th
      scope="row"
      className="border-line text-ink-muted sticky left-0 z-10 w-20 border-b bg-white px-3 py-2 text-left text-[12px] font-medium whitespace-nowrap"
    >
      {floor === 0 ? tt("ground") : tt("floor", { n: floor })}
    </th>
  );
}

/** One flat on the map: coloured by status, dimmed when filtered out, ringed when it fits a lead. */
export function PlanCell({
  u,
  compact = false,
  dim = false,
  score = null,
  selecting = false,
  selected = false,
  left = null,
  onClick,
}: {
  u: Pick<Unit, "unitNumber" | "bhk" | "status" | "pricePaise" | "rentPaise" | "listingKind">;
  compact?: boolean;
  dim?: boolean;
  score?: number | null;
  selecting?: boolean;
  selected?: boolean;
  left?: ReturnType<typeof holdLeft>;
  onClick?: () => void;
}) {
  const t = useTranslations("inventory");
  const tp = useTranslations("inventory.plan");
  const tm = useTranslations("inventory.map");
  const bhk = u.bhk ? `${u.bhk} BHK` : "—";
  const amount = u.listingKind === "rental" ? u.rentPaise : u.pricePaise;
  const leftText = left ? tm(left.unit === "h" ? "hoursLeft" : "minutesLeft", { n: left.n }) : null;
  const label = [
    tp("unitLabel", { number: u.unitNumber, bhk, status: t(`unitStatus.${u.status}`) }),
    leftText,
    score !== null ? tm("fitScore", { score }) : null,
    selecting && selected ? tm("isSelected") : null,
  ]
    .filter(Boolean)
    .join(", ");
  const selectable = selecting && u.status === "available";
  return (
    <button
      type="button"
      data-testid="plan-unit"
      data-dim={dim || undefined}
      data-fit={score !== null || undefined}
      onClick={onClick}
      aria-label={label}
      aria-pressed={selecting ? selected : undefined}
      aria-disabled={selecting && !selectable ? true : undefined}
      className={cn(
        "press focus-visible:ring-brand-600 relative flex shrink-0 flex-col items-start justify-center rounded-xl border bg-gradient-to-br text-left transition-[opacity,box-shadow,border-color] duration-200 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none",
        compact ? "min-h-11 min-w-16 px-2 py-1" : "min-h-16 w-24 px-2.5 py-1.5",
        cellTone(u.status),
        dim && "opacity-30",
        score !== null && !dim && "ring-brand-600 ring-2 ring-offset-1",
        selected && "ring-brand-900 ring-[3px] ring-offset-1",
        selecting && !selectable && "cursor-not-allowed",
      )}
    >
      <span className="flex w-full items-center justify-between gap-1 font-semibold">
        <span className={cn("whitespace-nowrap", compact && "text-[12px]")}>{u.unitNumber}</span>
        {selected ? (
          <Check className="size-3.5" aria-hidden />
        ) : u.status === "hold" ? (
          <Clock className="size-3.5" aria-hidden />
        ) : null}
      </span>
      {compact ? (
        <span className="text-[10px] opacity-80">{bhk}</span>
      ) : (
        <>
          <span className="text-[11px] opacity-80">
            {bhk}
            {score !== null ? (
              <span className="text-brand-900 font-semibold"> · {score}%</span>
            ) : null}
          </span>
          {leftText ? (
            <span className="text-[11px] font-medium whitespace-nowrap">{leftText}</span>
          ) : amount !== null ? (
            <span className="text-[11px] font-medium whitespace-nowrap">
              {u.listingKind === "rental" ? formatRent(amount) : formatINR(amount)}
            </span>
          ) : null}
        </>
      )}
    </button>
  );
}

/** One unit: details, the cost from the active sheet, and what you can do with it. */
export function UnitSheet({
  u,
  d,
  sheet,
  onClose,
}: {
  u: Unit;
  d: {
    can: { manage: boolean; hold: boolean; owners?: boolean; book?: boolean };
    towers: ProjectDetail["towers"];
    project: { id: string; name: string };
    projects?: { id: string; name: string }[];
  };
  sheet: SheetInput | null;
  onClose: () => void;
}) {
  const t = useTranslations("inventory");
  const tu = useTranslations("inventory.unit");
  const tr = useTranslations("inventory.rental");
  const tm = useTranslations("matching.buyers");
  const tp = useTranslations("inventory.plan");
  const { run, pending, error } = useRun();
  const [sub, setSub] = useState<"hold" | "edit" | null>(null);
  const rental = u.listingKind === "rental";
  const statuses = (
    rental
      ? (["available", "blocked", "rented"] as const)
      : (["available", "blocked", "booked", "sold"] as const)
  ).filter((s) => s !== u.status);
  const tower = d.towers.find((x) => x.id === u.towerId);
  const area = sheet?.basis === "super" ? u.superSqft : u.carpetSqft;
  const rows: [string, React.ReactNode][] = [
    [tu("tower"), tower?.name ?? "—"],
    [tu("floor"), u.floor ?? "—"],
    [tu("bhk"), u.bhk ? `${u.bhk} BHK` : "—"],
    [tu("type"), t(`propertyType.${u.propertyType}`)],
    [tu("carpet"), u.carpetSqft ? formatArea(u.carpetSqft) : "—"],
    [tu("super"), u.superSqft ? formatArea(u.superSqft) : "—"],
    [tu("facing"), u.facing ? t(`facing.${u.facing}`) : "—"],
    [tu("parkings"), u.parkings ?? "—"],
    ...(rental
      ? ([
          [tr("deposit"), u.depositPaise !== null ? formatINRFull(u.depositPaise) : "—"],
          [tr("maintenance"), u.maintenancePaise !== null ? formatRent(u.maintenancePaise) : "—"],
          [tr("furnishing"), u.furnishing ? tr(`furnishings.${u.furnishing}`) : "—"],
          [tr("availableFrom"), u.availableFrom ? formatDate(u.availableFrom) : "—"],
        ] as [string, React.ReactNode][])
      : []),
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`${d.project.name} · ${u.unitNumber}`}
        className="max-h-[90vh] max-w-xl overflow-y-auto"
      >
        <div className="space-y-4" data-testid="unit-sheet">
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip tone={u.status === "blocked" ? "neutral" : undefined} status={u.status}>
              {t(`unitStatus.${u.status}`)}
            </StatusChip>
            {rental && u.rentPaise !== null ? (
              <span className="text-price text-kpi font-semibold tracking-tight">
                {formatRent(u.rentPaise)}
              </span>
            ) : null}
            {!rental && u.pricePaise !== null ? (
              <span className="text-price text-kpi font-semibold tracking-tight">
                {formatINR(u.pricePaise)}
              </span>
            ) : null}
            {!rental && u.pricePaise !== null && u.carpetSqft ? (
              <span className="text-ink-muted text-[12px]">
                {tu("rate", { rate: formatPerSqft(perSqft(u.pricePaise, u.carpetSqft)) })}
              </span>
            ) : null}
          </div>
          {u.status === "hold" && u.holdUntil ? (
            <Alert tone="info">
              {u.mine
                ? tp("heldByYou", { time: formatDateTime(u.holdUntil) })
                : tp("heldBy", { name: u.holdByName ?? "—", time: formatDateTime(u.holdUntil) })}
              {u.holdNote ? (
                <span className="block text-[12px] opacity-80">{u.holdNote}</span>
              ) : null}
            </Alert>
          ) : null}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[14px] sm:grid-cols-4">
            {rows.map(([k, v]) => (
              <div key={k}>
                <dt className="text-ink-muted text-[12px]">{k}</dt>
                <dd className="text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          {u.notes ? <p className="text-ink-soft text-[13px]">{u.notes}</p> : null}
          {u.ownerId && d.can.owners ? (
            <Link
              href={`/inventory/owners/${u.ownerId}`}
              className="text-brand-700 inline-flex items-center gap-1.5 text-[14px] font-medium hover:underline"
            >
              <UserRound className="size-4" aria-hidden /> {tr("ownerLink")}
            </Link>
          ) : null}
          {/* Resale and rental prices are the owner's, not a developer price sheet. */}
          {u.listingKind !== "primary" ? null : (
            <div className="glass-inset rounded-2xl p-4">
              <p className="text-ink mb-2 text-[13px] font-medium">{tu("breakdown")}</p>
              {!sheet ? (
                <p className="text-ink-muted text-[13px]">{tu("noSheet")}</p>
              ) : !area ? (
                <p className="text-ink-muted text-[13px]">{tu("noArea")}</p>
              ) : (
                <PriceBreakdownList sheet={sheet} area={area} floor={u.floor ?? 0} />
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {d.can.hold && u.status === "available" ? (
              <Button onClick={() => setSub("hold")}>
                <Clock aria-hidden /> {tu("hold")}
              </Button>
            ) : null}
            {u.status === "hold" && (u.mine || d.can.manage) ? (
              <Button
                variant="secondary"
                loading={pending}
                onClick={() => run(() => releaseUnitAction({ unitId: u.id }), onClose)}
              >
                {tu("release")}
              </Button>
            ) : null}
            {d.can.manage ? (
              <>
                <label className="sr-only" htmlFor={`status-${u.id}`}>
                  {tu("markAs")}
                </label>
                <select
                  id={`status-${u.id}`}
                  className="glass-inset text-brand-900 focus-visible:ring-brand-600 h-10 rounded-xl px-3 text-[14px] focus-visible:ring-2 focus-visible:outline-none"
                  value=""
                  disabled={pending}
                  onChange={(e) => {
                    const status = statuses.find((s) => s === e.target.value);
                    if (status) run(() => setUnitStatusAction({ unitId: u.id, status }));
                  }}
                >
                  <option value="">{tu("markAs")}…</option>
                  {statuses.map((s) => (
                    <option key={s} value={s}>
                      {t(`unitStatus.${s}`)}
                    </option>
                  ))}
                </select>
                <Button variant="ghost" onClick={() => setSub("edit")}>
                  <Pencil aria-hidden /> {tu("edit")}
                </Button>
                {u.status !== "booked" && u.status !== "sold" && u.status !== "rented" ? (
                  <Button
                    variant="ghost"
                    className="text-rose-700"
                    onClick={() =>
                      confirm(tu("deleteConfirm")) &&
                      run(() => deleteUnitAction({ unitId: u.id }), onClose)
                    }
                  >
                    <Trash2 aria-hidden /> {tu("delete")}
                  </Button>
                ) : null}
              </>
            ) : null}
            {d.can.book &&
            u.listingKind !== "rental" &&
            (u.status === "available" || (u.status === "hold" && u.mine)) ? (
              <Link
                href={`/bookings?unit=${u.id}`}
                className="press bg-brand-900 hover:bg-brand-800 focus-visible:ring-brand-600 inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[14px] font-medium text-white focus-visible:ring-2 focus-visible:outline-none"
              >
                <Handshake className="size-4" aria-hidden /> {tu("book")}
              </Link>
            ) : null}
            {u.status === "available" || u.status === "hold" ? (
              <Link
                href={`/inventory/units/${u.id}`}
                className="text-brand-700 hover:bg-brand-50 focus-visible:ring-brand-600 inline-flex h-10 items-center gap-2 rounded-xl px-3 text-[14px] font-medium focus-visible:ring-2 focus-visible:outline-none"
              >
                <Users className="size-4" aria-hidden /> {tm("action")}
              </Link>
            ) : null}
          </div>
        </div>
        {sub === "hold" ? (
          <HoldDialog
            open
            onOpenChange={(o) => !o && setSub(null)}
            unitId={u.id}
            unitNumber={u.unitNumber}
          />
        ) : null}
        {sub === "edit" ? (
          <UnitDialog
            open
            onOpenChange={(o) => !o && setSub(null)}
            towers={d.towers}
            projects={u.listingKind === "primary" ? undefined : d.projects}
            initial={unitDraft(u, d.project.id)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
