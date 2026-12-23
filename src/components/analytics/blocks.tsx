import { ArrowDownRight, ArrowRight, ArrowUpRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { pct } from "@/lib/analytics";
import { cn } from "@/lib/cn";
import { Sparkline } from "./charts";

/**
 * Shared analytics blocks (M41): the look the Overview introduced, reused on Today, Reports,
 * Team and the lead page. Server components; the charts they use are in ./charts.
 */

const linkCls =
  "focus-visible:ring-brand-600 rounded-xl focus-visible:ring-2 focus-visible:outline-none";

export function SectionTitle({
  title,
  sub,
  href,
  label,
}: {
  title: string;
  sub?: string;
  href?: string;
  label?: string;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{title}</h2>
        {sub ? <p className="text-ink-muted mt-0.5 text-[12px]">{sub}</p> : null}
      </div>
      {href && label ? (
        <Link
          href={href}
          className={cn(
            "text-brand-700 hover:text-brand-900 inline-flex min-h-10 shrink-0 items-center gap-1 px-1 text-[13px] font-medium",
            linkCls,
          )}
        >
          {label} <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

/** "Up from 3" in words, with an arrow; brand green up, rose down (never colour alone). */
export async function Delta({
  now,
  before,
  beforeDisplay,
  onDark = false,
}: {
  now: number;
  before: number;
  beforeDisplay: string;
  onDark?: boolean;
}) {
  const t = await getTranslations("analytics");
  const Icon: LucideIcon | null =
    now === before ? null : now > before ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium",
        now === before
          ? onDark
            ? "bg-white/10 text-white/75"
            : "bg-ivory text-ink-muted"
          : now > before
            ? onDark
              ? "text-mint bg-white/10"
              : "bg-brand-50 text-brand-700"
            : onDark
              ? "bg-white/10 text-rose-200"
              : "bg-rose-50 text-rose-700",
      )}
    >
      {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
      {now === before
        ? t("same")
        : now > before
          ? t("up", { before: beforeDisplay })
          : t("down", { before: beforeDisplay })}
    </span>
  );
}

/** A KPI tile: value, change against last month, progress to target, 12-month trend. */
export async function KpiTile({
  label,
  now,
  before,
  display,
  beforeDisplay,
  hint,
  series,
  target,
  testId,
}: {
  label: string;
  now: number;
  /** Last period's figure; leave out when there is nothing fair to compare with. */
  before?: number;
  display: string;
  beforeDisplay?: string;
  /** A line under the value, for when there is no comparison. */
  hint?: string;
  series?: number[];
  target?: { value: number; display: string } | null;
  testId: string;
}) {
  const t = await getTranslations("analytics");
  const done = target && target.value > 0 ? Math.min(100, pct(now, target.value)) : null;
  return (
    <Card
      className="flex flex-col p-4 transition-transform duration-300 hover:-translate-y-1.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      data-testid={testId}
    >
      <p className="text-ink-muted text-[12px] font-medium">{label}</p>
      <p className="text-brand-900 mt-1 text-[22px] font-semibold tracking-tight tabular-nums">
        {display}
      </p>
      {before !== undefined ? (
        <div className="mt-1">
          <Delta now={now} before={before} beforeDisplay={beforeDisplay ?? String(before)} />
        </div>
      ) : hint ? (
        <p className="text-ink-muted mt-1 text-[12px]">{hint}</p>
      ) : null}
      {series ? (
        <Sparkline
          className="mt-auto pt-3"
          values={series}
          label={t("sparkLabel", { name: label, values: series.join(", ") })}
        />
      ) : null}
      {done !== null && target ? (
        <div className="mt-2">
          <div className="text-ink-muted mb-1 flex justify-between text-[11px]">
            <span>{t("ofTarget", { value: pct(now, target.value) })}</span>
            <span>{t("target", { value: target.display })}</span>
          </div>
          <div className="bg-brand-50 h-1.5 overflow-hidden rounded-full">
            <div className="bg-brand-600 h-full rounded-full" style={{ width: `${done}%` }} />
          </div>
        </div>
      ) : null}
    </Card>
  );
}

/** The dark headline band: an eyebrow line, a big figure, a sub line, an optional chart and stats. */
export function HeroBand({
  eyebrow,
  value,
  sub,
  badge,
  aside,
  stats,
  testId,
  children,
}: {
  eyebrow: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  badge?: React.ReactNode;
  aside?: React.ReactNode;
  stats?: { key: string; label: string; value: React.ReactNode; hint?: string }[];
  testId?: string;
  children?: React.ReactNode;
}) {
  return (
    <section
      className="glass-dark relative overflow-hidden rounded-[22px] p-6 text-white shadow-[0_18px_44px_-24px_rgba(4,28,24,.5)] sm:p-8"
      data-testid={testId}
    >
      <div
        aria-hidden
        className="bg-mint/20 pointer-events-none absolute -top-24 -right-24 size-72 rounded-full blur-3xl"
      />
      <div
        className={cn(
          "relative grid gap-6",
          aside ? "lg:grid-cols-[1.2fr_1fr] lg:items-end" : undefined,
        )}
      >
        <div className="min-w-0">
          <p className="text-mint text-[13px] font-medium">{eyebrow}</p>
          <div className="mt-2 text-[34px] leading-tight font-semibold tracking-tight tabular-nums sm:text-[44px] sm:leading-none">
            {value}
          </div>
          {sub ? <div className="mt-2 text-[15px] text-white/80">{sub}</div> : null}
          {badge ? <div className="mt-3">{badge}</div> : null}
        </div>
        {aside ? <div className="min-w-0">{aside}</div> : null}
      </div>
      {stats && stats.length ? (
        <dl
          className={cn(
            "relative mt-6 grid grid-cols-2 gap-3 border-t border-white/10 pt-5",
            stats.length >= 4 ? "sm:grid-cols-4" : "sm:grid-cols-3",
          )}
        >
          {stats.map((s) => (
            <div key={s.key} title={s.hint}>
              <dt className="text-[12px] text-white/65">{s.label}</dt>
              <dd className="mt-0.5 text-[22px] font-semibold tabular-nums">{s.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {children ? <div className="relative mt-5">{children}</div> : null}
    </section>
  );
}

/** A person's initials in a mint circle (decorative: the name is always shown beside it). */
export function Initials({ name, className }: { name: string; className?: string }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .map((x) => x[0]!.toUpperCase())
    .slice(0, 2)
    .join("");
  return (
    <span
      aria-hidden
      className={cn(
        "bg-brand-100 text-brand-800 flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
        className,
      )}
    >
      {letters}
    </span>
  );
}

/** An inline bar with its value as text beside it (the value carries the meaning, not the bar). */
export function ValueBar({
  value,
  max,
  display,
  className,
}: {
  value: number;
  max: number;
  display: string;
  className?: string;
}) {
  const w = max > 0 ? Math.max(value > 0 ? 3 : 0, (value / max) * 100) : 0;
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <span className="bg-brand-50 h-2 flex-1 overflow-hidden rounded-full">
        <span className="bg-brand-600 block h-full rounded-full" style={{ width: `${w}%` }} />
      </span>
      <span className="text-brand-900 min-w-16 text-right font-semibold tabular-nums">
        {display}
      </span>
    </span>
  );
}

/** A progress bar against a target, on the dark band (mint fill) or on a card (brand fill). */
export async function TargetBar({
  label,
  done,
  target,
  doneDisplay,
  targetDisplay,
  onDark = false,
}: {
  label: string;
  done: number;
  /** 0 or less means no target: the figure shows alone and the bar stays empty. */
  target: number;
  doneDisplay: string;
  targetDisplay: string;
  onDark?: boolean;
}) {
  const t = await getTranslations("analytics");
  const p = target > 0 ? pct(done, target) : null;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className={onDark ? "text-white/70" : "text-ink-muted"}>{label}</span>
        <span className={cn("font-medium tabular-nums", onDark ? "text-white" : "text-ink")}>
          {p !== null ? t("progress", { done: doneDisplay, target: targetDisplay }) : doneDisplay}
        </span>
      </div>
      <div
        className={cn(
          "mt-1 h-1.5 overflow-hidden rounded-full",
          onDark ? "bg-white/10" : "bg-brand-100",
        )}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p === null ? undefined : Math.min(p, 100)}
        aria-valuetext={p === null ? t("noTarget") : t("ofTarget", { value: p })}
      >
        {p !== null ? (
          <div
            className={cn("h-full rounded-full", onDark ? "bg-mint" : "bg-brand-600")}
            style={{ width: `${Math.min(p, 100)}%` }}
          />
        ) : null}
      </div>
    </div>
  );
}
