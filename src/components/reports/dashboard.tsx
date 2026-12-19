import { CalendarCheck2, Clock, Handshake, IndianRupee, Users } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { KpiCard } from "@/components/crm/blocks";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { DashboardData } from "@/server/queries/reports";
import { cn } from "@/lib/cn";
import { formatDate, formatINR } from "@/lib/format";
import { monthLabel } from "@/lib/report-labels";
import { ColumnChart, HBars } from "./bars";

const PERIODS = ["month", "quarter", "fy", "last30"] as const;

function Section({
  title,
  body,
  children,
  className,
}: {
  title: string;
  body?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("p-5", className)}>
      <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{title}</h2>
      {body ? <p className="text-ink-muted mb-4 text-[13px]">{body}</p> : <div className="mb-4" />}
      {children}
    </Card>
  );
}

export async function Dashboard({ d }: { d: DashboardData }) {
  const t = await getTranslations("reports");
  const tl = await getTranslations("leads.sources");
  const k = d.kpi;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t("period.label")} className="flex flex-wrap gap-1 text-[13px]">
          {PERIODS.map((p) => (
            <Link
              key={p}
              href={`/reports?period=${p}`}
              aria-current={d.period === p ? "page" : undefined}
              className={cn(
                "focus-visible:ring-brand-600 inline-flex h-9 items-center rounded-full px-3 focus-visible:ring-2 focus-visible:outline-none",
                d.period === p
                  ? "bg-brand-50 text-brand-900 font-medium"
                  : "text-ink-soft hover:text-brand-900",
              )}
            >
              {t(`period.${p}`)}
            </Link>
          ))}
        </nav>
        <p className="text-ink-muted text-[13px]">
          {t("range", { from: formatDate(d.from), to: formatDate(d.to) })}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {k.leads !== null ? <KpiCard label={t("kpi.leads")} value={k.leads} icon={Users} /> : null}
        {d.can.leads ? (
          <KpiCard
            label={t("kpi.sla")}
            value={k.slaPercent !== null ? `${k.slaPercent}%` : "—"}
            icon={Clock}
            hint={k.slaPercent !== null ? t("kpi.slaHint") : t("kpi.slaNone")}
          />
        ) : null}
        {k.visitsDone !== null ? (
          <KpiCard
            label={t("kpi.visits")}
            value={k.visitsDone}
            icon={CalendarCheck2}
            hint={t("kpi.visitsHint", { planned: k.visitsPlanned ?? 0 })}
          />
        ) : null}
        {k.bookings !== null ? (
          <KpiCard
            label={t("kpi.bookings")}
            value={k.bookings}
            icon={Handshake}
            hint={t("kpi.bookingsHint", { value: formatINR(k.bookingValuePaise ?? 0n) })}
          />
        ) : null}
        {k.commissionPaise !== null ? (
          <KpiCard
            label={t("kpi.commission")}
            value={formatINR(k.commissionPaise)}
            icon={IndianRupee}
          />
        ) : null}
      </div>

      {d.can.bookings ? (
        <Section title={t("trend.title")} body={t("trend.body")}>
          {d.trend.some((p) => p.bookings > 0) ? (
            <ColumnChart
              ariaLabel={t("trend.title")}
              points={d.trend.map((p) => ({
                key: p.month,
                label: monthLabel(p.month).slice(0, 3),
                value: Number(p.commissionPaise / 100n),
                display: formatINR(p.commissionPaise),
                title: t("trend.bar", {
                  month: monthLabel(p.month),
                  amount: formatINR(p.commissionPaise),
                  n: p.bookings,
                }),
              }))}
            />
          ) : (
            <p className="text-ink-muted text-[14px]">{t("trend.empty")}</p>
          )}
        </Section>
      ) : null}

      {d.can.leads ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t("funnel.title")} body={t("funnel.body")}>
            {d.funnel.length ? (
              <HBars
                ariaLabel={t("funnel.title")}
                rows={d.funnel.map((f) => ({ key: f.id, label: f.name, value: f.n }))}
              />
            ) : (
              <p className="text-ink-muted text-[14px]">{t("funnel.empty")}</p>
            )}
          </Section>
          <Section title={t("sources.title")} body={t("sources.body")}>
            {d.sources.length ? (
              <Table>
                <THead>
                  <TR>
                    <TH>{t("sources.source")}</TH>
                    <TH className="text-right">{t("sources.leads")}</TH>
                    <TH className="text-right">{t("sources.won")}</TH>
                    <TH className="text-right">{t("sources.rate")}</TH>
                  </TR>
                </THead>
                <TBody>
                  {d.sources.map((s) => (
                    <TR key={s.source}>
                      <TD>{tl(s.source)}</TD>
                      <TD className="text-right tabular-nums">{s.n}</TD>
                      <TD className="text-right tabular-nums">{s.won}</TD>
                      <TD className="text-right tabular-nums">
                        {s.n ? `${Math.round((s.won * 100) / s.n)}%` : "—"}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            ) : (
              <p className="text-ink-muted text-[14px]">{t("sources.empty")}</p>
            )}
          </Section>
        </div>
      ) : null}

      {d.team.length ? (
        <Section title={t("team.title")} body={t("team.body")}>
          <Table>
            <THead>
              <TR>
                <TH>{t("team.name")}</TH>
                <TH className="text-right">{t("team.leads")}</TH>
                <TH className="text-right">{t("team.visits")}</TH>
                {d.can.bookings ? <TH className="text-right">{t("team.bookings")}</TH> : null}
                {d.can.bookings ? <TH className="text-right">{t("team.commission")}</TH> : null}
              </TR>
            </THead>
            <TBody>
              {d.team.map((m) => (
                <TR key={m.userId}>
                  <TD className="font-medium">{m.name}</TD>
                  <TD className="text-right tabular-nums">{m.leads}</TD>
                  <TD className="text-right tabular-nums">{m.visits}</TD>
                  {d.can.bookings ? (
                    <TD className="text-right tabular-nums">{m.bookings}</TD>
                  ) : null}
                  {d.can.bookings ? (
                    <TD className="text-brand-900 text-right font-semibold tabular-nums">
                      {formatINR(m.commissionPaise)}
                    </TD>
                  ) : null}
                </TR>
              ))}
            </TBody>
          </Table>
        </Section>
      ) : null}
    </div>
  );
}
