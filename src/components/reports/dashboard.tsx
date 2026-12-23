import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { HeroBand, Initials, KpiTile, SectionTitle, ValueBar } from "@/components/analytics/blocks";
import { MonthColumns, Sparkline } from "@/components/analytics/charts";
import { Card } from "@/components/ui/card";
import type { DashboardData } from "@/server/queries/reports";
import { pct, rupees, shortMonth } from "@/lib/analytics";
import { cn } from "@/lib/cn";
import { formatDate, formatINR } from "@/lib/format";
import { monthLabel } from "@/lib/report-labels";
import { HBars } from "./bars";

const PERIODS = ["month", "quarter", "fy", "last30"] as const;

export async function Dashboard({ d }: { d: DashboardData }) {
  const t = await getTranslations("reports");
  const ta = await getTranslations("analytics");
  const tl = await getTranslations("leads.sources");
  const k = d.kpi;
  const range = t("range", { from: formatDate(d.from), to: formatDate(d.to) });
  const brokerageSeries = d.trend.map((p) => rupees(p.commissionPaise));
  const maxTeam = Math.max(
    0,
    ...d.team.map((m) => (d.can.bookings ? rupees(m.commissionPaise) : m.leads)),
  );
  const maxSource = Math.max(0, ...d.sources.map((s) => s.n));

  const heroStats = [
    k.leads !== null ? { key: "leads", label: t("kpi.leads"), value: k.leads } : null,
    k.slaPercent !== null ? { key: "sla", label: t("kpi.sla"), value: `${k.slaPercent}%` } : null,
    k.visitsDone !== null ? { key: "visits", label: t("kpi.visits"), value: k.visitsDone } : null,
    k.bookings !== null ? { key: "bookings", label: t("kpi.bookings"), value: k.bookings } : null,
  ].filter((x) => x !== null);

  return (
    <div className="space-y-6" data-testid="reports-dashboard">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t("period.label")} className="flex flex-wrap gap-1 text-[13px]">
          {PERIODS.map((p) => (
            <Link
              key={p}
              href={`/reports?period=${p}`}
              aria-current={d.period === p ? "page" : undefined}
              className={cn(
                "focus-visible:ring-brand-600 inline-flex min-h-10 items-center rounded-full px-3 focus-visible:ring-2 focus-visible:outline-none",
                d.period === p
                  ? "bg-brand-900 font-medium text-white"
                  : "text-ink-soft hover:text-brand-900 hover:bg-brand-50",
              )}
            >
              {t(`period.${p}`)}
            </Link>
          ))}
        </nav>
        <p className="text-ink-muted text-[13px]">{range}</p>
      </div>

      <HeroBand
        testId="reports-hero"
        eyebrow={`${t(`period.${d.period}`)} · ${range}`}
        value={
          k.commissionPaise !== null
            ? formatINR(k.commissionPaise)
            : (k.leads ?? 0).toLocaleString("en-IN")
        }
        sub={
          k.commissionPaise !== null
            ? t("hero.brokerageLine", {
                n: k.bookings ?? 0,
                value: formatINR(k.bookingValuePaise ?? 0n),
              })
            : t("hero.leadsLine")
        }
        aside={
          d.can.bookings ? (
            <div>
              <Sparkline
                onDark
                values={brokerageSeries}
                label={ta("sparkLabel", {
                  name: t("kpi.commission"),
                  values: brokerageSeries.join(", "),
                })}
                className="h-16"
              />
              <p className="mt-1 text-right text-[11px] text-white/60">{t("hero.trend")}</p>
            </div>
          ) : undefined
        }
        stats={heroStats}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {k.leads !== null ? (
          <KpiTile
            testId="rtile-leads"
            label={t("kpi.leads")}
            now={k.leads}
            display={k.leads.toLocaleString("en-IN")}
            hint={range}
            series={d.trend.map((p) => p.leads)}
          />
        ) : null}
        {k.visitsDone !== null ? (
          <KpiTile
            testId="rtile-visits"
            label={t("kpi.visits")}
            now={k.visitsDone}
            display={String(k.visitsDone)}
            hint={t("kpi.visitsHint", { planned: k.visitsPlanned ?? 0 })}
          />
        ) : null}
        {k.bookings !== null ? (
          <KpiTile
            testId="rtile-bookings"
            label={t("kpi.bookings")}
            now={k.bookings}
            display={String(k.bookings)}
            hint={t("kpi.bookingsHint", { value: formatINR(k.bookingValuePaise ?? 0n) })}
            series={d.trend.map((p) => p.bookings)}
          />
        ) : null}
        {k.commissionPaise !== null ? (
          <KpiTile
            testId="rtile-brokerage"
            label={t("kpi.commission")}
            now={rupees(k.commissionPaise)}
            display={formatINR(k.commissionPaise)}
            hint={range}
            series={brokerageSeries}
          />
        ) : null}
      </div>

      {d.can.bookings ? (
        <Card className="p-5" data-testid="reports-trend">
          <SectionTitle title={t("trend.title")} sub={t("trend.body")} />
          {d.trend.some((p) => p.bookings > 0) ? (
            <MonthColumns
              ariaLabel={t("trend.title")}
              points={d.trend.map((p) => ({
                key: p.month,
                label: shortMonth(p.month),
                value: rupees(p.commissionPaise),
                display: formatINR(p.commissionPaise),
                lines: [
                  monthLabel(p.month),
                  t("trend.lineBrokerage", { amount: formatINR(p.commissionPaise) }),
                  t("trend.lineBookings", { n: p.bookings, value: formatINR(p.valuePaise) }),
                  t("trend.lineLeads", { n: p.leads }),
                ],
              }))}
            />
          ) : (
            <p className="text-ink-muted text-[14px]">{t("trend.empty")}</p>
          )}
        </Card>
      ) : null}

      {d.can.leads ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5" data-testid="reports-funnel">
            <SectionTitle title={t("funnel.title")} sub={t("funnel.body")} />
            {d.funnel.length ? (
              <HBars
                ariaLabel={t("funnel.title")}
                rows={d.funnel.map((f) => ({ key: f.id, label: f.name, value: f.n }))}
              />
            ) : (
              <p className="text-ink-muted text-[14px]">{t("funnel.empty")}</p>
            )}
          </Card>
          <Card className="p-5" data-testid="reports-sources">
            <SectionTitle title={t("sources.title")} sub={t("sources.body")} />
            {d.sources.length ? (
              <ul className="space-y-3">
                {d.sources.map((s) => (
                  <li key={s.source} data-testid="source-row">
                    <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="text-ink truncate">{tl(s.source)}</span>
                      <span className="text-ink-muted shrink-0 tabular-nums">
                        {t("sources.line", { n: s.n, won: s.won, rate: pct(s.won, s.n) })}
                      </span>
                    </div>
                    <div className="bg-brand-50 relative h-2 overflow-hidden rounded-full">
                      <div
                        className="bg-brand-200 absolute inset-y-0 left-0 rounded-full"
                        style={{ width: `${maxSource ? (s.n / maxSource) * 100 : 0}%` }}
                      />
                      <div
                        className="bg-brand-700 absolute inset-y-0 left-0 rounded-full"
                        style={{ width: `${maxSource ? (s.won / maxSource) * 100 : 0}%` }}
                      />
                    </div>
                  </li>
                ))}
                <li className="text-ink-muted flex gap-4 pt-1 text-[11px]">
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden className="bg-brand-200 size-2.5 rounded-full" />
                    {t("sources.leads")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden className="bg-brand-700 size-2.5 rounded-full" />
                    {t("sources.won")}
                  </span>
                </li>
              </ul>
            ) : (
              <p className="text-ink-muted text-[14px]">{t("sources.empty")}</p>
            )}
          </Card>
        </div>
      ) : null}

      {d.team.length ? (
        <Card className="p-5" data-testid="reports-team">
          <SectionTitle title={t("team.title")} sub={t("team.body")} />
          <div className="hidden md:block">
            <table className="w-full text-[14px]">
              <thead>
                <tr className="text-ink-muted border-line border-b text-left text-[12px]">
                  <th className="py-2 font-medium">{t("team.name")}</th>
                  <th className="py-2 text-right font-medium">{t("team.leads")}</th>
                  <th className="py-2 text-right font-medium">{t("team.visits")}</th>
                  {d.can.bookings ? (
                    <th className="py-2 text-right font-medium">{t("team.bookings")}</th>
                  ) : null}
                  {d.can.bookings ? (
                    <th className="w-[34%] py-2 pl-6 text-right font-medium">
                      {t("team.commission")}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {d.team.map((m) => (
                  <tr key={m.userId} className="border-line border-b last:border-0">
                    <td className="py-2.5">
                      <span className="flex items-center gap-2.5">
                        <Initials name={m.name} />
                        <span className="text-ink font-medium">{m.name}</span>
                      </span>
                    </td>
                    <td className="py-2.5 text-right tabular-nums">{m.leads}</td>
                    <td className="py-2.5 text-right tabular-nums">{m.visits}</td>
                    {d.can.bookings ? (
                      <td className="py-2.5 text-right tabular-nums">{m.bookings}</td>
                    ) : null}
                    {d.can.bookings ? (
                      <td className="py-2.5 pl-6">
                        <ValueBar
                          value={rupees(m.commissionPaise)}
                          max={maxTeam}
                          display={formatINR(m.commissionPaise)}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-3 md:hidden">
            {d.team.map((m) => (
              <li key={m.userId} className="glass-inset rounded-2xl p-3">
                <div className="flex items-center gap-2.5">
                  <Initials name={m.name} />
                  <span className="text-ink font-medium">{m.name}</span>
                </div>
                <p className="text-ink-muted mt-1.5 text-[12px]">
                  {t("team.cardLine", { leads: m.leads, visits: m.visits })}
                  {d.can.bookings ? ` · ${t("team.cardBookings", { n: m.bookings })}` : ""}
                </p>
                {d.can.bookings ? (
                  <ValueBar
                    className="mt-2 text-[13px]"
                    value={rupees(m.commissionPaise)}
                    max={maxTeam}
                    display={formatINR(m.commissionPaise)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
