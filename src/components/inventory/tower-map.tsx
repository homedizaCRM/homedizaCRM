"use client";
import { Search, Send, Sparkles, SquareCheck, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { leadFitAction, type LeadFit } from "@/server/actions/plan";
import { commandSearch } from "@/server/actions/search";
import { cn } from "@/lib/cn";
import { formatINR } from "@/lib/format";

/**
 * Tower map tools (M13): filters that dim flats that do not fit, a "Fit a lead" overlay that rings
 * the flats a lead would like, and a selection bar to share several flats at once.
 */

export type MapFilters = {
  bhk: number[];
  facing: string;
  /** Upper bound in paise as a string (bigint does not survive React state well), or "". */
  max: string;
  freeOnly: boolean;
};
export const NO_FILTERS: MapFilters = { bhk: [], facing: "", max: "", freeOnly: false };
export const filtersOn = (f: MapFilters) =>
  f.bhk.length > 0 || f.facing !== "" || f.max !== "" || f.freeOnly;

type FilterUnit = {
  bhk: number | null;
  facing: string | null;
  pricePaise: bigint | null;
  rentPaise: bigint | null;
  listingKind: string;
  status: string;
};

export function passesFilters(u: FilterUnit, f: MapFilters) {
  if (f.bhk.length && (u.bhk === null || !f.bhk.includes(u.bhk))) return false;
  if (f.facing && u.facing !== f.facing) return false;
  if (f.freeOnly && u.status !== "available") return false;
  if (f.max) {
    const amount = u.listingKind === "rental" ? u.rentPaise : u.pricePaise;
    if (amount === null || amount > BigInt(f.max)) return false;
  }
  return true;
}

const LAKH = 100_000n * 100n;
const BUDGETS = [30n, 50n, 75n, 100n, 125n, 150n, 200n, 300n, 500n, 1000n].map((l) => l * LAKH);

export function MapFiltersBar({
  units,
  value,
  onChange,
}: {
  units: FilterUnit[];
  value: MapFilters;
  onChange: (f: MapFilters) => void;
}) {
  const t = useTranslations("inventory.map");
  const tf = useTranslations("inventory.facing");
  const bhks = [...new Set(units.map((u) => u.bhk).filter((b): b is number => b !== null))].sort(
    (a, b) => a - b,
  );
  const facings = [...new Set(units.map((u) => u.facing).filter((x): x is string => !!x))].sort();
  const prices = units
    .filter((u) => u.listingKind !== "rental")
    .map((u) => u.pricePaise)
    .filter((p): p is bigint => p !== null);
  const lo = prices.length ? prices.reduce((a, b) => (a < b ? a : b)) : null;
  const hi = prices.length ? prices.reduce((a, b) => (a > b ? a : b)) : null;
  // Only budgets that cut something: above the cheapest flat and below the dearest.
  const budgets = lo !== null && hi !== null ? BUDGETS.filter((b) => b >= lo && b < hi) : [];
  const chip = (on: boolean) =>
    cn(
      "focus-visible:ring-brand-600 h-10 rounded-full border px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
      on
        ? "border-brand-600 bg-brand-50 text-brand-900"
        : "border-line text-ink-soft hover:border-brand-200 bg-white",
    );
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("filters")}>
      {bhks.map((b) => {
        const on = value.bhk.includes(b);
        return (
          <button
            key={b}
            type="button"
            aria-pressed={on}
            className={chip(on)}
            onClick={() =>
              onChange({
                ...value,
                bhk: on ? value.bhk.filter((x) => x !== b) : [...value.bhk, b],
              })
            }
          >
            {t("bhk", { n: b })}
          </button>
        );
      })}
      {facings.length > 1 ? (
        <Select
          aria-label={t("facing")}
          className="h-10 w-auto rounded-full text-[13px]"
          value={value.facing}
          onChange={(e) => onChange({ ...value, facing: e.target.value })}
        >
          <option value="">{t("anyFacing")}</option>
          {facings.map((f) => (
            <option key={f} value={f}>
              {tf(f)}
            </option>
          ))}
        </Select>
      ) : null}
      {budgets.length ? (
        <Select
          aria-label={t("budget")}
          className="h-10 w-auto rounded-full text-[13px]"
          value={value.max}
          onChange={(e) => onChange({ ...value, max: e.target.value })}
        >
          <option value="">{t("anyBudget")}</option>
          {budgets.map((b) => (
            <option key={b.toString()} value={b.toString()}>
              {t("upTo", { amount: formatINR(b) })}
            </option>
          ))}
        </Select>
      ) : null}
      <button
        type="button"
        aria-pressed={value.freeOnly}
        className={chip(value.freeOnly)}
        onClick={() => onChange({ ...value, freeOnly: !value.freeOnly })}
      >
        {t("freeOnly")}
      </button>
      {filtersOn(value) ? (
        <Button variant="ghost" size="sm" onClick={() => onChange(NO_FILTERS)}>
          <X aria-hidden /> {t("clear")}
        </Button>
      ) : null}
    </div>
  );
}

/** Pick a lead in your scope (same search as Ctrl+K) and see which flats here suit them. */
export function LeadFitDialog({
  projectId,
  onFit,
  onClose,
}: {
  projectId: string;
  onFit: (fit: LeadFit) => void;
  onClose: () => void;
}) {
  const t = useTranslations("inventory.map");
  const te = useTranslations("errors");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; title: string; subtitle: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    const n = ++seq.current;
    const id = setTimeout(() => {
      start(async () => {
        const res = await commandSearch({ q: query });
        if (n === seq.current)
          setResults(res.ok ? res.data.filter((r) => r.type === "lead").slice(0, 6) : []);
      });
    }, 200);
    return () => clearTimeout(id);
  }, [q]);

  const pick = (leadId: string) =>
    start(async () => {
      const r = await leadFitAction({ projectId, leadId });
      if (!r.ok) {
        setError(te(r.error.code));
        return;
      }
      onFit(r.data);
    });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t("fitTitle")} description={t("fitDescription")}>
        <div className="space-y-3">
          {error ? <Alert tone="error">{error}</Alert> : null}
          <label className="relative block">
            <span className="sr-only">{t("searchLead")}</span>
            <Search
              className="text-ink-muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
              aria-hidden
            />
            <Input
              autoFocus
              value={q}
              placeholder={t("searchLead")}
              className="pl-9"
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <ul className="space-y-1" aria-busy={pending}>
            {q.trim().length >= 2
              ? results.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => pick(r.id)}
                      className="hover:bg-brand-50 focus-visible:ring-brand-600 flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-[14px] focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <span className="text-ink font-medium">{r.title}</span>
                      <span className="text-ink-muted text-[12px]">{r.subtitle}</span>
                    </button>
                  </li>
                ))
              : null}
          </ul>
          {q.trim().length >= 2 && !pending && !results.length ? (
            <p className="text-ink-muted text-[13px]">{t("noLeads")}</p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function FitBanner({
  fit,
  shown,
  onClear,
}: {
  fit: LeadFit;
  /** How many fitting flats are on the map right now (filters may hide some). */
  shown: number;
  onClear: () => void;
}) {
  const t = useTranslations("inventory.map");
  return (
    <div
      className="border-brand-200 bg-brand-50 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2.5"
      data-testid="fit-banner"
    >
      <p className="text-brand-900 flex items-center gap-2 text-[14px]">
        <Sparkles className="size-4" aria-hidden />
        {fit.needsCriteria
          ? t("needsCriteria", { name: fit.lead.name })
          : t("fitting", { name: fit.lead.name, count: shown })}
      </p>
      <Button variant="ghost" size="sm" onClick={onClear}>
        <X aria-hidden /> {t("clearFit")}
      </Button>
    </div>
  );
}

/** Sticky bar while choosing flats: how many, and share them with the chosen lead. */
export function SelectionBar({
  count,
  leadName,
  onShare,
  onCancel,
}: {
  count: number;
  leadName: string | null;
  onShare: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("inventory.map");
  return (
    <div
      className="glass-dark sticky bottom-20 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-white md:bottom-4"
      data-testid="selection-bar"
    >
      <p className="flex items-center gap-2 text-[14px]">
        <SquareCheck className="text-mint size-4" aria-hidden />
        {count ? t("selected", { count }) : t("tapToSelect")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="text-white hover:text-white"
          onClick={onCancel}
        >
          {t("cancel")}
        </Button>
        <Button
          size="sm"
          className="text-brand-900 hover:bg-brand-50 bg-white"
          disabled={!count}
          onClick={onShare}
        >
          <Send aria-hidden /> {leadName ? t("shareWith", { name: leadName }) : t("share")}
        </Button>
      </div>
    </div>
  );
}

/** "3 h left" / "25 min left" for a hold; null once it has run out or before the clock is known. */
export function holdLeft(holdUntil: Date | string | null, now: number | null) {
  if (!holdUntil || now === null) return null;
  const ms = new Date(holdUntil).getTime() - now;
  if (ms <= 0) return null;
  const min = Math.ceil(ms / 60_000);
  return min >= 60
    ? { unit: "h" as const, n: Math.floor(min / 60) }
    : { unit: "m" as const, n: min };
}
