"use client";
import { Flame, Snowflake, TrendingDown } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime } from "@/lib/format";
import { HOT_AT, WARM_AT, type ScoreBand, type ScoreLine } from "@/lib/lead-score";
import type { LeadScoreData, TodayScoresData } from "@/server/queries/lead-scores";

const TONE: Record<ScoreBand, ChipTone> = { hot: "orange", warm: "amber", cold: "neutral" };

/** "Hot · 82". The band is in words, so the colour is never the only signal. */
export function ScoreChip({ score, band }: { score: number; band: ScoreBand }) {
  const t = useTranslations("scores");
  return (
    <StatusChip tone={TONE[band]}>
      <span aria-label={t("chipLabel", { band: t(`band.${band}`), score })}>
        {t(`band.${band}`)} · {score}
      </span>
    </StatusChip>
  );
}

function Reason({ line }: { line: ScoreLine }) {
  const t = useTranslations("scores");
  return (
    <li className="flex items-baseline justify-between gap-3 py-1.5 text-[13px]">
      <span className="text-ink-soft">{t(`factors.${line.key}`)}</span>
      <span
        className={cn(
          "shrink-0 font-medium tabular-nums",
          line.points > 0 ? "text-emerald-700" : "text-rose-700",
        )}
      >
        {line.points > 0 ? `+${line.points}` : `−${Math.abs(line.points)}`}
      </span>
    </li>
  );
}

/** The lead page's score card: the number on a 0–100 bar, and why. */
export function LeadScoreCard({ data }: { data: LeadScoreData }) {
  const t = useTranslations("scores");
  const s = data.score;
  if (!s) return null;
  return (
    <section
      className="glass-shine space-y-3 rounded-[var(--radius-card)] p-5"
      aria-labelledby="lead-score-title"
      data-testid="lead-score"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="lead-score-title"
          className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold"
        >
          <Flame className="size-4" aria-hidden /> {t("title")}
        </h2>
        <ScoreChip score={s.score} band={s.band} />
      </div>
      <div
        className="bg-line/70 relative h-2 overflow-hidden rounded-full"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={s.score}
        aria-label={t("meter")}
      >
        <div
          className={cn(
            "absolute inset-y-0 left-0 rounded-full",
            s.band === "hot"
              ? "bg-orange-500"
              : s.band === "warm"
                ? "bg-amber-400"
                : "bg-ink-muted",
          )}
          style={{ width: `${s.score}%` }}
        />
        <span
          aria-hidden
          className="absolute inset-y-0 w-px bg-white"
          style={{ left: `${WARM_AT}%` }}
        />
        <span
          aria-hidden
          className="absolute inset-y-0 w-px bg-white"
          style={{ left: `${HOT_AT}%` }}
        />
      </div>
      <p className="text-ink-muted text-[12px]">{t("bands", { warm: WARM_AT, hot: HOT_AT })}</p>
      {s.factors.length ? (
        <>
          <h3 className="text-ink text-[13px] font-medium">{t("why")}</h3>
          <ul className="divide-line/70 divide-y">
            {s.factors.map((f) => (
              <Reason key={f.key} line={f} />
            ))}
          </ul>
        </>
      ) : (
        <p className="text-ink-muted text-[13px]">{t("noReasons")}</p>
      )}
      <p className="text-ink-muted text-[12px]">
        {t("updated", { at: formatDateTime(s.scoredAt) })}
      </p>
    </section>
  );
}

function LeadRow({
  r,
  extra,
  reason,
}: {
  r: TodayScoresData["callFirst"][number];
  extra?: string;
  /** In place of the score's top reason. */
  reason?: string;
}) {
  const t = useTranslations("scores");
  // The most telling reason: the biggest plus that is not just the stage.
  const top =
    r.factors.find((f) => f.points > 0 && f.key !== "stage") ?? r.factors.find((f) => f.points > 0);
  return (
    <li>
      <Link
        href={`/leads/${r.leadId}`}
        className="glass-inset focus-visible:ring-brand-600 flex min-h-12 items-center justify-between gap-3 rounded-2xl px-3 py-2.5 transition-colors duration-200 hover:bg-white focus-visible:ring-2 focus-visible:outline-none"
      >
        <span className="min-w-0">
          <span className="text-brand-900 block truncate text-[15px] font-medium">{r.name}</span>
          <span className="text-ink-muted block truncate text-[12px]">
            {[r.stageName, reason ?? (top ? t(`factors.${top.key}`) : null), extra]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <ScoreChip score={r.score} band={r.band} />
      </Link>
    </li>
  );
}

/** Today: the user's leads to call first, and (for managers) hot leads that went cold this week. */
export function TodayScores({ data }: { data: TodayScoresData }) {
  const t = useTranslations("scores");
  if (!data.callFirst.length && !data.wentCold.length) return null;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <section
        className="glass-shine min-w-0 space-y-3 rounded-[var(--radius-card)] p-5"
        aria-labelledby="call-first-title"
        data-testid="call-first"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="call-first-title"
            className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight"
          >
            <Flame className="size-5 text-orange-500" aria-hidden />
            {data.team ? t("callFirstTeam") : t("callFirst")}
          </h2>
          <Link
            href="/leads?sort=score"
            className="text-brand-700 focus-visible:ring-brand-600 inline-flex min-h-10 items-center rounded-xl px-2 text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            {t("seeAll")}
          </Link>
        </div>
        {data.callFirst.length ? (
          <ul className="space-y-2">
            {data.callFirst.map((r) => (
              <LeadRow
                key={r.leadId}
                r={r}
                extra={data.team && r.ownerName ? r.ownerName : undefined}
              />
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-[13px]">{t("callFirstEmpty")}</p>
        )}
      </section>
      <section
        className="glass-shine min-w-0 space-y-3 rounded-[var(--radius-card)] p-5"
        aria-labelledby="went-cold-title"
        data-testid="went-cold"
      >
        <h2
          id="went-cold-title"
          className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight"
        >
          <TrendingDown className="size-5 text-rose-600" aria-hidden />
          {data.team ? t("wentColdTeam") : t("wentCold")}
        </h2>
        {data.wentCold.length ? (
          <ul className="space-y-2">
            {data.wentCold.map((r) => (
              <LeadRow
                key={r.leadId}
                r={r}
                reason={r.cooledAt ? t("cooledOn", { date: formatDate(r.cooledAt) }) : undefined}
                extra={data.team && r.ownerName ? r.ownerName : undefined}
              />
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted flex items-center gap-2 text-[13px]">
            <Snowflake className="size-4" aria-hidden /> {t("wentColdEmpty")}
          </p>
        )}
      </section>
    </div>
  );
}
