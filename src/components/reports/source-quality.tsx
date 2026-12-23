import {
  AlertTriangle,
  CalendarCheck2,
  Clock,
  Download,
  PhoneCall,
  Sparkles,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { KpiCard } from "@/components/crm/blocks";
import { StatusChip } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { SourceQualityData } from "@/server/queries/source-quality";
import { cn } from "@/lib/cn";
import { formatDate, formatINR } from "@/lib/format";
import { minutesLabel, pct, type SourceInsight } from "@/lib/source-quality";
import { HBars } from "./bars";

const PERIODS = ["month", "quarter", "fy", "last30"] as const;
type Line = SourceQualityData["sources"][number];

const inr = (p: string) => formatINR(BigInt(p));
const per = (p: string | null, n: number) =>
  p === null || n === 0 || BigInt(p) === 0n ? "—" : formatINR(BigInt(p) / BigInt(n));
const rate = (n: number, of: number) => {
  const v = pct(n, of);
  return v === null ? "—" : `${v}%`;
};

const GOOD: SourceInsight[] = ["best", "cheapest"];

/** Reports → Lead sources: which sources bring buyers who answer, visit and book. */
export async function SourceQuality({
  d,
  canExport,
}: {
  d: SourceQualityData;
  canExport: boolean;
}) {
  const t = await getTranslations("sourceQuality");
  const tr = await getTranslations("reports");
  const ts = await getTranslations("leads.sources");
  const tl = await getTranslations("winback.lost.reasons");
  const total = d.total;
  return (
    <div className="space-y-6" data-testid="source-quality">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={tr("period.label")} className="flex flex-wrap gap-1 text-[13px]">
          {PERIODS.map((p) => (
            <Link
              key={p}
              href={`/reports?tab=sources&period=${p}`}
              aria-current={d.period.key === p ? "page" : undefined}
              className={cn(
                "focus-visible:ring-brand-600 inline-flex h-10 items-center rounded-full px-3 focus-visible:ring-2 focus-visible:outline-none",
                d.period.key === p
                  ? "bg-brand-50 text-brand-900 font-medium"
                  : "text-ink-soft hover:text-brand-900",
              )}
            >
              {tr(`period.${p}`)}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <p className="text-ink-muted text-[13px]">
            {tr("range", { from: formatDate(d.period.from), to: formatDate(d.period.to) })}
          </p>
          {canExport ? (
            <Button asChild variant="secondary">
              <a
                href={`/api/reports/sources?period=${d.period.key}`}
                data-testid="sources-download"
              >
                <Download aria-hidden /> {t("download")}
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard icon={Users} label={t("kpi.leads")} value={total.leads} />
        <KpiCard
          icon={PhoneCall}
          label={t("kpi.reached")}
          value={rate(total.reached, total.leads)}
          hint={t("kpi.ofLeads", { n: total.reached, total: total.leads })}
        />
        <KpiCard
          icon={Trophy}
          label={t("kpi.booked")}
          value={total.booked}
          hint={rate(total.booked, total.leads)}
        />
        {total.spendPaise !== null ? (
          <KpiCard
            icon={Wallet}
            label={t("kpi.perBooking")}
            value={per(total.spendPaise, total.booked)}
            hint={BigInt(total.spendPaise) > 0n ? inr(total.spendPaise) : undefined}
          />
        ) : null}
      </div>

      {d.sources.length === 0 ? (
        <Card className="p-6 text-[15px]">{t("empty")}</Card>
      ) : (
        <>
          {d.insights.length ? (
            <Card className="p-5" data-testid="source-insights">
              <h2 className="text-brand-900 mb-3 text-xl font-semibold tracking-tight">
                {t("insightsTitle")}
              </h2>
              <ul className="space-y-2">
                {d.insights.map((i, n) => {
                  const good = GOOD.includes(i.key);
                  const Icon = good ? Sparkles : i.key === "slow" ? Clock : AlertTriangle;
                  return (
                    <li
                      key={`${i.key}-${i.source}-${n}`}
                      className="glass-inset flex items-start gap-3 rounded-xl p-3 text-[14px]"
                      data-testid={`insight-${i.key}`}
                    >
                      <Icon
                        className={cn(
                          "mt-0.5 size-4 shrink-0",
                          good ? "text-brand-600" : "text-amber-600",
                        )}
                        aria-hidden
                      />
                      <span className="text-ink">
                        {t(`insights.${i.key}`, {
                          source: ts(i.source),
                          value: i.value ?? 0,
                          amount: i.value !== null ? formatINR(BigInt(i.value)) : "",
                          time: minutesLabel(i.value),
                          target: d.targetMinutes,
                        })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="p-5">
              <h2 className="text-brand-900 mb-4 text-xl font-semibold tracking-tight">
                {t("cols.bookRate")}
              </h2>
              <HBars
                ariaLabel={t("cols.bookRate")}
                rows={d.sources
                  .filter((s) => s.leads > 0)
                  .map((s) => ({
                    key: s.source,
                    label: ts(s.source),
                    value: s.booked / s.leads,
                    display: `${rate(s.booked, s.leads)} · ${s.booked}/${s.leads}`,
                  }))
                  .sort((a, b) => b.value - a.value)}
              />
            </Card>
            <Card className="p-5">
              <h2 className="text-brand-900 mb-4 text-xl font-semibold tracking-tight">
                {t("cols.median")}
              </h2>
              <HBars
                ariaLabel={t("cols.median")}
                rows={d.sources
                  .filter((s) => s.medianMinutes !== null)
                  .map((s) => ({
                    key: s.source,
                    label: ts(s.source),
                    value: s.medianMinutes!,
                    display: minutesLabel(s.medianMinutes),
                  }))
                  .sort((a, b) => a.value - b.value)}
              />
            </Card>
          </div>

          {/* Desktop: one plain table (no blur on long lists). */}
          <Card className="hidden overflow-x-auto p-5 lg:block">
            <table className="w-full text-[13px]" data-testid="sources-table">
              <thead>
                <tr className="text-ink-muted border-line border-b text-left text-[12px]">
                  <th className="py-2 pr-3 font-medium">{t("cols.source")}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t("cols.leads")}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t("cols.reachedRate")}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t("cols.onTime")}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t("cols.median")}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t("cols.visitRate")}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t("cols.booked")}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t("cols.bookRate")}</th>
                  <th className="py-2 pr-3 font-medium">{t("cols.topLost")}</th>
                  {d.can.money ? (
                    <>
                      <th className="py-2 pr-3 text-right font-medium">{t("cols.spend")}</th>
                      <th className="py-2 pr-3 text-right font-medium">{t("cols.perLead")}</th>
                      <th className="py-2 text-right font-medium">{t("cols.perBooking")}</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {d.sources.map((s) => (
                  <SourceRows
                    key={s.source}
                    s={s}
                    money={d.can.money}
                    name={ts(s.source)}
                    reason={s.topLostReason ? tl(s.topLostReason) : "—"}
                  />
                ))}
              </tbody>
            </table>
          </Card>

          {/* Phones and tablets: a card per source. */}
          <ul className="space-y-3 lg:hidden">
            {d.sources.map((s) => (
              <li
                key={s.source}
                className="glass-shine rounded-[var(--radius-card)] p-4"
                data-testid="source-card"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-ink text-[15px] font-semibold">{ts(s.source)}</h3>
                  <StatusChip tone={s.booked ? "emerald" : "neutral"}>
                    {rate(s.booked, s.leads)} · {s.booked}
                  </StatusChip>
                </div>
                <p className="text-ink-soft mt-1 text-[13px]">
                  {t("funnelLabel", {
                    reached: s.reached,
                    visited: s.visited,
                    booked: s.booked,
                    leads: s.leads,
                  })}
                </p>
                <p className="text-ink-muted mt-1 flex flex-wrap gap-x-3 text-[12px]">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3.5" aria-hidden />
                    {t("medianLine", { time: minutesLabel(s.medianMinutes) })}
                  </span>
                  {s.withSla ? (
                    <span className="inline-flex items-center gap-1">
                      <CalendarCheck2 className="size-3.5" aria-hidden />
                      {t("onTimeLine", { value: pct(s.onTime, s.withSla) ?? 0 })}
                    </span>
                  ) : null}
                  {s.lost && s.topLostReason ? (
                    <span>{t("lostLine", { lost: s.lost, reason: tl(s.topLostReason) })}</span>
                  ) : null}
                </p>
                {d.can.money && s.spendPaise !== null && BigInt(s.spendPaise) > 0n ? (
                  <p className="text-brand-900 mt-2 text-[13px] font-medium">
                    {t("cols.spend")} {inr(s.spendPaise)} · {t("cols.perBooking")}{" "}
                    {per(s.spendPaise, s.booked)}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-ink-muted text-[12px]">
            {t("scopeNote")} {d.can.money ? t("moneyNote") : null}
          </p>
        </>
      )}
    </div>
  );
}

function SourceRows({
  s,
  money,
  name,
  reason,
}: {
  s: Line;
  money: boolean;
  name: string;
  reason: string;
}) {
  const row = (l: Line | Line["lines"][number], sub: boolean, key: string) => (
    <tr
      key={key}
      className={cn("border-line border-b last:border-0", sub && "text-ink-soft")}
      data-testid={sub ? "source-line" : "source-row"}
    >
      <td className={cn("py-2.5 pr-3", sub ? "pl-4 text-[12px]" : "text-ink font-medium")}>
        {sub ? l.label : name}
      </td>
      <td className="py-2.5 pr-3 text-right tabular-nums">{l.leads}</td>
      <td className="py-2.5 pr-3 text-right tabular-nums">{rate(l.reached, l.leads)}</td>
      <td className="py-2.5 pr-3 text-right tabular-nums">{rate(l.onTime, l.withSla)}</td>
      <td className="py-2.5 pr-3 text-right tabular-nums">
        {sub ? "" : minutesLabel(l.medianMinutes)}
      </td>
      <td className="py-2.5 pr-3 text-right tabular-nums">{rate(l.visited, l.leads)}</td>
      <td className="py-2.5 pr-3 text-right tabular-nums">{l.booked}</td>
      <td className="text-brand-900 py-2.5 pr-3 text-right font-semibold tabular-nums">
        {rate(l.booked, l.leads)}
      </td>
      <td className="py-2.5 pr-3">{sub ? "" : reason}</td>
      {money ? (
        <>
          <td className="py-2.5 pr-3 text-right tabular-nums">
            {l.spendPaise !== null && BigInt(l.spendPaise) > 0n ? inr(l.spendPaise) : "—"}
          </td>
          <td className="py-2.5 pr-3 text-right tabular-nums">{per(l.spendPaise, l.leads)}</td>
          <td className="py-2.5 text-right tabular-nums">{per(l.spendPaise, l.booked)}</td>
        </>
      ) : null}
    </tr>
  );
  return (
    <>
      {row(s, false, s.source)}
      {s.lines.map((l) => row(l, true, `${s.source}-${l.label}`))}
    </>
  );
}

/** /design sample: the insight line and a source card. */
export function SourceQualitySample() {
  return (
    <ul className="space-y-2">
      <li className="glass-inset flex items-start gap-3 rounded-xl p-3 text-[14px]">
        <Sparkles className="text-brand-600 mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="text-ink">Referral turns the most leads into bookings (40%).</span>
      </li>
      <li className="glass-inset flex items-start gap-3 rounded-xl p-3 text-[14px]">
        <Clock className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
        <span className="text-ink">
          Property portal leads wait 2 h 10 min for a first call (half of them longer). Your target
          is 15 min.
        </span>
      </li>
    </ul>
  );
}
