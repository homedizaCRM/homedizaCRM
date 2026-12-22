"use client";
import { X } from "lucide-react";
import Link from "next/link";
import { ScoreChip } from "@/components/scores/score";
import type { ScoreBand } from "@/lib/lead-score";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { inputClass } from "@/components/ui/input";
import { Avatar } from "@/components/ui/misc";
import { cn } from "@/lib/cn";
import { formatBhk, formatBudget, formatDate, formatTime } from "@/lib/format";
import { minutesUntil } from "@/lib/sla";

/** A pipeline stage, in the stage's own tone. */
export function StageChip({ name, tone }: { name: string; tone: ChipTone }) {
  return <StatusChip tone={tone}>{name}</StatusChip>;
}

/** Pill toggles for small multi-choice sets (BHK, property type, consent purposes). */
export function ToggleGroup<T extends string | number>({
  options,
  value,
  onChange,
  label,
  render,
  name,
}: {
  options: readonly T[];
  value: readonly T[];
  onChange: (v: T[]) => void;
  label: string;
  render: (v: T) => string;
  name: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button
            key={String(o)}
            type="button"
            name={name}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o) : [...value, o])}
            className={cn(
              "press focus-visible:ring-brand-600 inline-flex h-10 items-center rounded-full border px-4 text-[13px] font-medium transition-colors duration-200 focus-visible:ring-2 focus-visible:outline-none",
              on
                ? "border-brand-900 bg-brand-900 text-white"
                : "border-line text-ink-soft hover:border-brand-200 hover:text-brand-900 bg-white",
            )}
          >
            {render(o)}
          </button>
        );
      })}
    </div>
  );
}

/** Free-form chips (tags, localities). Enter or comma adds; the x removes. */
export function TagInput({
  id,
  value,
  onChange,
  placeholder,
  max = 15,
  lowercase = false,
}: {
  id: string;
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  max?: number;
  lowercase?: boolean;
}) {
  const tc = useTranslations("common");
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const v = (lowercase ? raw.toLowerCase() : raw).trim().slice(0, 60);
    if (v && !value.includes(v) && value.length < max) onChange([...value, v]);
    setDraft("");
  };
  return (
    <div className={cn(inputClass, "flex h-auto min-h-10 flex-wrap items-center gap-1.5 py-1.5")}>
      {value.map((v) => (
        <span
          key={v}
          className="bg-brand-50 text-brand-800 inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-[13px]"
        >
          {v}
          <button
            type="button"
            className="hover:bg-brand-100 inline-flex size-6 items-center justify-center rounded-full"
            aria-label={`${tc("remove")} ${v}`}
            onClick={() => onChange(value.filter((x) => x !== v))}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        placeholder={value.length ? undefined : placeholder}
        onChange={(e) => {
          const v = e.target.value;
          if (v.endsWith(",")) add(v.slice(0, -1));
          else setDraft(v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add(draft);
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => draft && add(draft)}
        className="min-w-24 flex-1 bg-transparent text-[15px] outline-none"
      />
    </div>
  );
}

export type LeadCardData = {
  id: string;
  name: string;
  phone: { display: string; masked: boolean } | null;
  stageName: string;
  stageTone: ChipTone;
  ownerName: string | null;
  budgetMinPaise: bigint | null;
  budgetMaxPaise: bigint | null;
  /** "rent" shows the budget as monthly rent. */
  purpose?: string | null;
  bhk: number[];
  localities: string[];
  lastActivityAt: Date;
  firstResponseDueAt?: Date | null;
  firstRespondedAt?: Date | null;
  overdueTasks?: number;
  /** M27: the lead score, when it has one. */
  score?: number | null;
  band?: ScoreBand | null;
};

/** Rose "2 overdue" chip for leads with open tasks past due. */
export function OverdueChip({ n }: { n: number | undefined }) {
  const t = useTranslations("leads.lists");
  if (!n) return null;
  return <StatusChip tone="rose">{t("overdueBadge", { n })}</StatusChip>;
}

/** Mobile list card for a lead. */
export function LeadCard({
  lead,
  selectable,
  actions,
}: {
  lead: LeadCardData;
  selectable?: React.ReactNode;
  /** Quick actions row (call, WhatsApp, more); sits above the card's full-size link. */
  actions?: React.ReactNode;
}) {
  const t = useTranslations("leads");
  const need = [formatBhk(lead.bhk), lead.localities.slice(0, 2).join(", ")]
    .filter(Boolean)
    .join(" · ");
  const hasBudget = lead.budgetMinPaise !== null || lead.budgetMaxPaise !== null;
  return (
    <div className="glass-shine lift relative rounded-[var(--radius-card)] p-4">
      <div className="flex items-start gap-3">
        {selectable}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Link
              href={`/leads/${lead.id}`}
              className="text-brand-900 focus-visible:ring-brand-600 truncate text-[16px] font-semibold after:absolute after:inset-0 after:content-[''] focus-visible:ring-2 focus-visible:outline-none"
            >
              {lead.name}
            </Link>
            <StageChip name={lead.stageName} tone={lead.stageTone} />
          </div>
          {lead.score != null && lead.band ? (
            <ScoreChip score={lead.score} band={lead.band} />
          ) : null}
          <OverdueChip n={lead.overdueTasks} />
          <SlaChip
            dueAt={lead.firstResponseDueAt ?? null}
            respondedAt={lead.firstRespondedAt ?? null}
          />
          {lead.phone ? (
            <p className="text-ink-soft mt-0.5 text-[13px] tabular-nums">{lead.phone.display}</p>
          ) : null}
          <p className="text-brand-900 mt-2 text-[15px] font-semibold">
            {hasBudget
              ? formatBudget(lead.budgetMinPaise, lead.budgetMaxPaise, lead.purpose)
              : t("noBudget")}
          </p>
          {need ? <p className="text-ink-soft text-[13px]">{need}</p> : null}
          <div className="text-ink-muted mt-3 flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5">
              <Avatar name={lead.ownerName ?? "?"} className="size-6 text-[10px]" />
              {lead.ownerName ?? t("unassigned")}
            </span>
            <span>{formatDate(lead.lastActivityAt)}</span>
          </div>
          {actions ? (
            <div className="border-line mt-3 flex justify-end border-t pt-2">{actions}</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** First-response clock: amber while waiting, rose once overdue. Nothing once answered. */
export function SlaChip({
  dueAt,
  respondedAt,
  closed = false,
}: {
  dueAt: Date | null;
  respondedAt: Date | null;
  closed?: boolean;
}) {
  const t = useTranslations("leads.sla");
  if (!dueAt || respondedAt || closed) return null;
  const min = minutesUntil(new Date(dueAt), new Date());
  if (min >= 0 && min > 24 * 60) return null;
  return (
    <StatusChip tone={min < 0 ? "rose" : "amber"}>
      {/* The minute count can tick between server render and hydration. */}
      <span suppressHydrationWarning>
        {min < 0
          ? t("overdue", { min: -min })
          : min > 60
            ? t("dueAt", { time: formatTime(dueAt) })
            : t("dueIn", { min })}
      </span>
    </StatusChip>
  );
}
