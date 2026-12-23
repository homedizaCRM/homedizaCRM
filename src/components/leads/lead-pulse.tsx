"use client";
import { Activity } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import type { LeadPulse } from "@/lib/analytics";
import { cn } from "@/lib/cn";

/**
 * M41: the lead's engagement at a glance, in the right rail: age, touches, last touch and
 * touches per week for 8 weeks. Worked out on the server from the activity history.
 */
export function LeadPulseCard({ p }: { p: LeadPulse }) {
  const t = useTranslations("leadPulse");
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...p.weekly);
  const weekLabel = (i: number) => {
    const ago = p.weekly.length - 1 - i;
    return ago === 0 ? t("thisWeek") : t("weeksAgo", { n: ago });
  };
  const stale = p.lastTouchDays === null || p.lastTouchDays >= 7;
  return (
    <Card className="p-4" data-testid="lead-pulse">
      <h2 className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold tracking-tight">
        <Activity className="text-brand-600 size-4" aria-hidden /> {t("title")}
      </h2>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        <div className="glass-inset rounded-xl p-2.5">
          <dt className="text-ink-muted text-[11px]">{t("age")}</dt>
          <dd className="text-brand-900 text-[16px] leading-tight font-semibold tabular-nums">
            {t("days", { n: p.ageDays })}
          </dd>
        </div>
        <div className="glass-inset rounded-xl p-2.5">
          <dt className="text-ink-muted text-[11px]">{t("touches")}</dt>
          <dd className="text-brand-900 text-[16px] leading-tight font-semibold tabular-nums">
            {p.touches}
          </dd>
        </div>
        <div className="glass-inset rounded-xl p-2.5" data-testid="pulse-last">
          <dt className="text-ink-muted text-[11px]">{t("last")}</dt>
          <dd
            className={cn(
              "text-[16px] leading-tight font-semibold tabular-nums",
              stale ? "text-rose-700" : "text-brand-900",
            )}
          >
            {p.lastTouchDays === null
              ? t("never")
              : p.lastTouchDays === 0
                ? t("today")
                : t("daysAgo", { n: p.lastTouchDays })}
          </dd>
        </div>
      </dl>

      <div className="mt-4">
        <div className="text-ink-muted mb-1.5 flex items-baseline justify-between text-[11px]">
          <span>{t("weekly")}</span>
          <span role="status" aria-live="polite" className="text-ink tabular-nums">
            {hover !== null
              ? t("weekValue", { week: weekLabel(hover), n: p.weekly[hover] ?? 0 })
              : null}
          </span>
        </div>
        <div
          className="focus-visible:ring-brand-600 flex h-14 items-end gap-1.5 rounded-lg focus-visible:ring-2 focus-visible:outline-none"
          role="img"
          tabIndex={0}
          aria-label={t("weeklyLabel", { values: p.weekly.join(", ") })}
          onMouseLeave={() => setHover(null)}
          onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            const last = p.weekly.length - 1;
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setHover((h) =>
                h === null
                  ? last
                  : Math.min(last, Math.max(0, h + (e.key === "ArrowRight" ? 1 : -1))),
              );
            }
          }}
        >
          {p.weekly.map((n, i) => (
            <button
              key={i}
              type="button"
              tabIndex={-1}
              aria-hidden
              className="flex h-full flex-1 cursor-default items-end"
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
            >
              <span
                className={cn(
                  "block w-full rounded-t-[4px] transition-colors duration-200 motion-reduce:transition-none",
                  n === 0 ? "bg-brand-100" : hover === i ? "bg-brand-800" : "bg-brand-600",
                  i === p.weekly.length - 1 && n > 0 && hover !== i && "bg-brand-500",
                )}
                style={{ height: n === 0 ? 3 : `${Math.max(12, (n / max) * 100)}%` }}
              />
            </button>
          ))}
        </div>
        <div className="text-ink-muted mt-1 flex justify-between text-[10px]">
          <span>{t("weeksAgo", { n: p.weekly.length - 1 })}</span>
          <span>{t("thisWeek")}</span>
        </div>
      </div>

      <ul className="text-ink-soft mt-3 flex flex-wrap gap-1.5 text-[12px]">
        {(["calls", "whatsapp", "visits", "notes"] as const).map((k) => (
          <li key={k} className="bg-brand-50 rounded-full px-2.5 py-1 tabular-nums">
            {t(`kinds.${k}`, { n: p[k] })}
          </li>
        ))}
      </ul>
    </Card>
  );
}
