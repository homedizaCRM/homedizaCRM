import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { StatusChip } from "@/components/crm/status-chip";
import { HBars } from "@/components/reports/bars";
import { Card } from "@/components/ui/card";
import type { OverviewData } from "@/server/queries/overview";
import { cn } from "@/lib/cn";
import { formatDate, formatINR } from "@/lib/format";
import { WARNING_LINKS } from "@/lib/overview";
import { AgeingBar, LeadFlow, MonthColumns, Sparkline } from "./charts";

const inr = (p: string) => formatINR(BigInt(p));
const big = (p: string | null | undefined) => BigInt(p ?? "0");
const rupees = (p: string | null | undefined) => Number(big(p) / 100n);
const linkCls =
  "focus-visible:ring-brand-600 rounded-xl focus-visible:ring-2 focus-visible:outline-none";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (key: string) => MONTHS[Number(key.slice(5, 7)) - 1] ?? key;
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

function SectionTitle({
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
async function Delta({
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
  const t = await getTranslations("overview.month");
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
async function KpiTile({
  label,
  now,
  before,
  display,
  beforeDisplay,
  series,
  target,
  testId,
}: {
  label: string;
  now: number;
  before: number;
  display: string;
  beforeDisplay: string;
  series: number[];
  target?: { value: number; display: string } | null;
  testId: string;
}) {
  const t = await getTranslations("overview");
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
      <div className="mt-1">
        <Delta now={now} before={before} beforeDisplay={beforeDisplay} />
      </div>
      <Sparkline
        className="mt-3"
        values={series}
        label={t("charts.sparkLabel", { name: label, values: series.join(", ") })}
      />
      {done !== null && target ? (
        <div className="mt-2">
          <div className="text-ink-muted mb-1 flex justify-between text-[11px]">
            <span>{t("month.ofTarget", { value: pct(now, target.value) })}</span>
            <span>{t("month.target", { value: target.display })}</span>
          </div>
          <div className="bg-brand-50 h-1.5 overflow-hidden rounded-full">
            <div className="bg-brand-600 h-full rounded-full" style={{ width: `${done}%` }} />
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function MoneyRow({
  label,
  amount,
  sub,
  href,
  tone,
  testId,
}: {
  label: string;
  amount: string;
  sub?: string;
  href: string;
  tone?: "rose" | "amber";
  testId: string;
}) {
  const zero = big(amount) === 0n;
  return (
    <li>
      <Link
        href={href}
        data-testid={testId}
        className={cn(
          "glass-inset flex min-h-14 items-center justify-between gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-white",
          linkCls,
        )}
      >
        <span className="min-w-0">
          <span className="text-ink block text-[14px]">{label}</span>
          {sub ? <span className="text-ink-muted block text-[12px]">{sub}</span> : null}
        </span>
        <span
          className={cn(
            "shrink-0 text-[17px] font-semibold tabular-nums",
            zero
              ? "text-ink-muted"
              : tone === "rose"
                ? "text-rose-700"
                : tone === "amber"
                  ? "text-amber-700"
                  : "text-brand-900",
          )}
        >
          {inr(amount)}
        </span>
      </Link>
    </li>
  );
}

/** The owner dashboard. */
export async function Overview({ d }: { d: OverviewData }) {
  const t = await getTranslations("overview");
  const tr = await getTranslations("roles");
  const ts = await getTranslations("leads.sources");
  const tm = d.thisMonth;
  const lm = d.lastMonth;
  const tr12 = d.trends.monthly;
  const warnings = d.warnings.filter((w) => w.n > 0);
  const out = d.moneyOut;
  const anyOut = out.partnerPayouts || out.referralRewards || out.staffIncentives;
  const monthName = short(d.trends.daily.month);
  const prevName = short(d.trends.daily.prevMonth);
  const seeMoney = tm.bookings !== null;

  // Hero figures.
  const toCollect =
    (d.moneyIn.buyerPayments
      ? big(d.moneyIn.buyerPayments.overdue.amountPaise) +
        big(d.moneyIn.buyerPayments.dueSoon.amountPaise)
      : 0n) + (d.moneyIn.brokerage ? big(d.moneyIn.brokerage.outstandingPaise) : 0n);
  const owedOut =
    big(out.partnerPayouts?.amountPaise) +
    big(out.referralRewards?.amountPaise) +
    big(out.staffIncentives?.toApprove.amountPaise) +
    big(out.staffIncentives?.toPay.amountPaise);
  const heroStats = [
    { k: "pipeline", v: inr(d.pipeline.budgetPaise), show: true },
    {
      k: "toCollect",
      v: formatINR(toCollect),
      show: !!(d.moneyIn.buyerPayments || d.moneyIn.brokerage),
    },
    { k: "owed", v: formatINR(owedOut), show: !!anyOut },
  ].filter((s) => s.show);

  // Funnel steps (visits and bookings only with their permissions).
  const f = d.trends.funnel;
  const steps = [
    { k: "funnelLeads", n: f.leads },
    { k: "funnelReached", n: f.reached },
    ...(f.visited !== null ? [{ k: "funnelVisited", n: f.visited }] : []),
    ...(f.booked !== null ? [{ k: "funnelBooked", n: f.booked }] : []),
  ];
  const teamMax = Math.max(1, ...d.team.map((p) => rupees(p.valuePaise)));

  return (
    <div className="space-y-6" data-testid="overview">
      {/* Hero: the month in one line, and the three totals an owner asks about first. */}
      <section
        className="glass-dark relative overflow-hidden rounded-[22px] p-6 text-white shadow-[0_18px_44px_-24px_rgba(4,28,24,.5)] sm:p-8"
        aria-labelledby="ov-hero"
        data-testid="overview-hero"
      >
        <div
          aria-hidden
          className="bg-mint/20 pointer-events-none absolute -top-24 -right-24 size-72 rounded-full blur-3xl"
        />
        <div className="relative grid gap-6 lg:grid-cols-[1.2fr_1fr] lg:items-end">
          <div>
            <p id="ov-hero" className="text-mint text-[13px] font-medium">
              {t("hero.label", { month: monthName })} · {formatDate(d.today)}
            </p>
            {seeMoney ? (
              <>
                <p className="mt-2 text-[40px] leading-none font-semibold tracking-tight tabular-nums sm:text-[48px]">
                  {inr(tm.valuePaise ?? "0")}
                </p>
                <p className="mt-2 text-[15px] text-white/80">
                  {t("hero.bookingsLine", {
                    n: tm.bookings ?? 0,
                    brokerage: inr(tm.brokeragePaise ?? "0"),
                  })}
                </p>
                <div className="mt-3">
                  <Delta
                    onDark
                    now={rupees(tm.valuePaise)}
                    before={rupees(lm.valuePaise)}
                    beforeDisplay={inr(lm.valuePaise ?? "0")}
                  />
                </div>
              </>
            ) : (
              <>
                <p className="mt-2 text-[40px] leading-none font-semibold tracking-tight tabular-nums">
                  {tm.newLeads}
                </p>
                <p className="mt-2 text-[15px] text-white/80">{t("hero.leadsHeadline")}</p>
              </>
            )}
          </div>
          <div>
            <Sparkline
              onDark
              className="h-16"
              values={tr12.map((m) => (seeMoney ? rupees(m.valuePaise) : m.leads))}
              label={t("hero.trend")}
            />
            <p className="mt-1 text-right text-[11px] text-white/60">
              {seeMoney ? t("hero.trend") : t("charts.leadsMonthsSub")}
            </p>
          </div>
        </div>
        <dl className="relative mt-6 grid grid-cols-1 gap-3 border-t border-white/10 pt-5 sm:grid-cols-3">
          {heroStats.map((s) => (
            <div key={s.k}>
              <dt className="text-[12px] text-white/65">{t(`hero.${s.k}`)}</dt>
              <dd className="mt-0.5 text-[22px] font-semibold tabular-nums">{s.v}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Needs attention. */}
      <Card className="p-5" data-testid="overview-warnings">
        <SectionTitle title={t("warnings.title")} />
        {warnings.length === 0 ? (
          <p className="text-ink inline-flex items-center gap-2 text-[15px]">
            <CheckCircle2 className="text-brand-600 size-4" aria-hidden /> {t("warnings.allClear")}
          </p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {warnings.map((w) => (
              <li key={w.key}>
                <Link
                  href={WARNING_LINKS[w.key]}
                  data-testid={`warning-${w.key}`}
                  className={cn(
                    "glass-inset group flex min-h-16 items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-white",
                    linkCls,
                  )}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                    <AlertTriangle className="size-4" aria-hidden />
                  </span>
                  <span className="text-ink min-w-0 flex-1 text-[13px] leading-snug">
                    {t(`warnings.${w.key}`, { n: w.n })}
                  </span>
                  <span className="text-brand-700 shrink-0 text-[12px] font-medium group-hover:underline">
                    {t("warnings.see")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* KPI tiles with 12-month trends. */}
      <section aria-labelledby="ov-month">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="ov-month" className="text-brand-900 text-xl font-semibold tracking-tight">
            {t("month.title")}
          </h2>
          <p className="text-ink-muted text-[12px]">{t("month.vsLast")}</p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiTile
            testId="tile-leads"
            label={t("month.newLeads")}
            now={tm.newLeads}
            before={lm.newLeads}
            display={String(tm.newLeads)}
            beforeDisplay={String(lm.newLeads)}
            series={tr12.map((m) => m.leads)}
          />
          {tm.visitsDone !== null ? (
            <KpiTile
              testId="tile-visits"
              label={t("month.visitsDone")}
              now={tm.visitsDone}
              before={lm.visitsDone ?? 0}
              display={String(tm.visitsDone)}
              beforeDisplay={String(lm.visitsDone ?? 0)}
              series={tr12.map((m) => m.visits ?? 0)}
              target={
                d.target ? { value: d.target.visits, display: String(d.target.visits) } : null
              }
            />
          ) : null}
          {tm.bookings !== null ? (
            <>
              <KpiTile
                testId="tile-bookings"
                label={t("month.bookings")}
                now={tm.bookings}
                before={lm.bookings ?? 0}
                display={String(tm.bookings)}
                beforeDisplay={String(lm.bookings ?? 0)}
                series={tr12.map((m) => m.bookings ?? 0)}
                target={
                  d.target ? { value: d.target.bookings, display: String(d.target.bookings) } : null
                }
              />
              <KpiTile
                testId="tile-brokerage"
                label={t("month.brokerage")}
                now={rupees(tm.brokeragePaise)}
                before={rupees(lm.brokeragePaise)}
                display={inr(tm.brokeragePaise ?? "0")}
                beforeDisplay={inr(lm.brokeragePaise ?? "0")}
                series={tr12.map((m) => rupees(m.brokeragePaise))}
              />
            </>
          ) : null}
        </div>
      </section>

      {/* Lead flow and the funnel. */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2" data-testid="overview-flow">
          <SectionTitle title={t("charts.flowTitle")} sub={t("charts.flowSub")} />
          <LeadFlow
            thisMonth={d.trends.daily.thisMonth}
            lastMonth={d.trends.daily.lastMonth}
            daysInMonth={d.trends.daily.daysInMonth}
            labels={{
              title: t("charts.flowTitle"),
              thisMonth: t("charts.thisMonth", { month: monthName }),
              lastMonth: t("charts.lastMonth", { month: prevName }),
              dayPrefix: monthName,
            }}
          />
        </Card>
        <Card className="p-5" data-testid="overview-funnel">
          <SectionTitle
            title={t("charts.funnelTitle")}
            sub={t("charts.funnelSub", { days: f.days })}
          />
          <ol className="space-y-3">
            {steps.map((s, i) => {
              const prev = i ? steps[i - 1]!.n : s.n;
              const w = f.leads ? Math.max(s.n ? 4 : 0, pct(s.n, f.leads)) : 0;
              return (
                <li key={s.k}>
                  <div className="mb-1 flex items-baseline justify-between text-[13px]">
                    <span className="text-ink">{t(`charts.${s.k}`)}</span>
                    <span className="text-brand-900 font-semibold tabular-nums">{s.n}</span>
                  </div>
                  <div className="bg-brand-50 h-7 overflow-hidden rounded-lg">
                    <div
                      className="bg-brand-600 h-full rounded-lg transition-[width] duration-300 motion-reduce:transition-none"
                      style={{ width: `${w}%`, opacity: 1 - i * 0.15 }}
                    />
                  </div>
                  {i ? (
                    <p className="text-ink-muted mt-1 text-[11px]">
                      {t("charts.funnelStep", { value: pct(s.n, prev) })}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {f.booked !== null && f.leads ? (
            <p className="text-brand-900 bg-brand-50 mt-4 rounded-xl px-3 py-2 text-[13px] font-medium">
              {t("charts.funnelOverall", { value: pct(f.booked, f.leads) })}
            </p>
          ) : null}
        </Card>
      </div>

      {/* Bookings by month and where leads come from. */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2" data-testid="overview-months">
          <SectionTitle
            title={seeMoney ? t("charts.monthsTitle") : t("month.newLeads")}
            sub={seeMoney ? t("charts.monthsSub") : t("charts.leadsMonthsSub")}
            href={seeMoney ? "/bookings" : "/leads"}
            label={seeMoney ? t("links.bookings") : t("links.leads")}
          />
          <MonthColumns
            ariaLabel={seeMoney ? t("charts.monthsTitle") : t("charts.leadsMonthsSub")}
            points={tr12.map((m) => ({
              key: m.month,
              label: short(m.month),
              value: seeMoney ? rupees(m.valuePaise) : m.leads,
              display: seeMoney ? inr(m.valuePaise ?? "0") : String(m.leads),
              lines: seeMoney
                ? [
                    t("charts.monthsCount", { n: m.bookings ?? 0 }),
                    t("charts.monthsBrokerage", { amount: inr(m.brokeragePaise ?? "0") }),
                    `${t("month.newLeads")}: ${m.leads}`,
                  ]
                : [],
            }))}
          />
        </Card>
        <Card className="p-5" data-testid="overview-sources">
          <SectionTitle
            title={t("charts.sourcesTitle")}
            sub={t("charts.sourcesSub")}
            href="/reports?tab=sources"
            label={t("links.reports")}
          />
          <HBars
            ariaLabel={t("charts.sourcesTitle")}
            rows={d.trends.sources.map((s) => ({
              key: s.source,
              label: s.source === "rest" ? t("charts.sourcesRest") : ts(s.source),
              value: s.leads,
              display: s.booked !== null ? `${s.leads} (${s.booked})` : String(s.leads),
              title: t("charts.sourcesHint", { leads: s.leads, booked: s.booked ?? "—" }),
            }))}
          />
        </Card>
      </div>

      {/* Pipeline, money in, money out. */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5" data-testid="overview-pipeline">
          <SectionTitle title={t("pipeline.title")} href="/leads" label={t("links.leads")} />
          <dl className="mb-5 grid grid-cols-2 gap-3">
            {[
              { k: "open", v: String(d.pipeline.openLeads) },
              { k: "hot", v: String(d.pipeline.hot) },
              { k: "budget", v: inr(d.pipeline.budgetPaise), title: t("pipeline.budgetHint") },
              { k: "unassigned", v: String(d.pipeline.unassigned) },
            ].map((x) => (
              <div key={x.k} title={x.title} className="glass-inset rounded-xl px-3 py-2">
                <dt className="text-ink-muted text-[11px]">{t(`pipeline.${x.k}`)}</dt>
                <dd className="text-brand-900 text-[18px] font-semibold tabular-nums">{x.v}</dd>
              </div>
            ))}
          </dl>
          <HBars
            ariaLabel={t("pipeline.stagesLabel")}
            rows={d.pipeline.stages.map((s) => ({
              key: s.name,
              label: s.name,
              value: s.n,
              display: String(s.n),
              title: `${s.name}: ${s.n} · ${inr(s.budgetPaise)}`,
            }))}
          />
          {d.pipeline.onHold && d.pipeline.onHold.n > 0 ? (
            <p className="text-ink-soft mt-4 flex items-center gap-2 text-[13px]">
              <StatusChip tone="amber">{d.pipeline.onHold.n}</StatusChip>
              {t("pipeline.onHold")} · {inr(d.pipeline.onHold.valuePaise)}
            </p>
          ) : null}
        </Card>

        {d.moneyIn.buyerPayments || d.moneyIn.brokerage ? (
          <Card className="p-5" data-testid="overview-money-in">
            <SectionTitle title={t("moneyIn.title")} />
            <ul className="space-y-2">
              {d.moneyIn.buyerPayments ? (
                <>
                  <MoneyRow
                    testId="money-overdue"
                    label={t("moneyIn.overdue")}
                    sub={t("moneyIn.count", { n: d.moneyIn.buyerPayments.overdue.n })}
                    amount={d.moneyIn.buyerPayments.overdue.amountPaise}
                    href="/bookings"
                    tone="rose"
                  />
                  <MoneyRow
                    testId="money-due-soon"
                    label={t("moneyIn.dueSoon")}
                    sub={t("moneyIn.count", { n: d.moneyIn.buyerPayments.dueSoon.n })}
                    amount={d.moneyIn.buyerPayments.dueSoon.amountPaise}
                    href="/bookings"
                    tone="amber"
                  />
                </>
              ) : null}
              {d.moneyIn.brokerage ? (
                <>
                  <MoneyRow
                    testId="money-brokerage"
                    label={t("moneyIn.brokerageOut")}
                    sub={`${inr(d.moneyIn.brokerage.overduePaise)} ${t("moneyIn.brokerageOverdue")}`}
                    amount={d.moneyIn.brokerage.outstandingPaise}
                    href="/bookings?tab=collections"
                  />
                  <MoneyRow
                    testId="money-unbilled"
                    label={t("moneyIn.unbilled")}
                    amount={d.moneyIn.brokerage.unbilledPaise}
                    href="/bookings?tab=collections"
                  />
                </>
              ) : null}
            </ul>
            {d.moneyIn.brokerage && big(d.moneyIn.brokerage.outstandingPaise) > 0n ? (
              <div className="mt-5">
                <p className="text-ink-soft mb-2 text-[12px] font-medium">
                  {t("charts.ageingTitle")}
                </p>
                <AgeingBar
                  ariaLabel={t("charts.ageingTitle")}
                  segments={d.moneyIn.brokerage.ageing.map((a) => ({
                    key: a.bucket,
                    label: t(`charts.ageing.${a.bucket}`),
                    value: rupees(a.amountPaise),
                    display: inr(a.amountPaise),
                  }))}
                />
              </div>
            ) : null}
          </Card>
        ) : null}

        {anyOut ? (
          <Card className="p-5" data-testid="overview-money-out">
            <SectionTitle title={t("moneyOut.title")} />
            <ul className="space-y-2">
              {out.partnerPayouts ? (
                <MoneyRow
                  testId="owed-partners"
                  label={t("moneyOut.partners")}
                  sub={t("moneyOut.count", { n: out.partnerPayouts.n })}
                  amount={out.partnerPayouts.amountPaise}
                  href="/bookings?tab=payouts"
                />
              ) : null}
              {out.referralRewards ? (
                <MoneyRow
                  testId="owed-referrals"
                  label={t("moneyOut.referrals")}
                  sub={t("moneyOut.count", { n: out.referralRewards.n })}
                  amount={out.referralRewards.amountPaise}
                  href="/leads/referrals"
                />
              ) : null}
              {out.staffIncentives ? (
                <>
                  <MoneyRow
                    testId="owed-incentives-approve"
                    label={t("moneyOut.incentivesApprove")}
                    sub={t("moneyOut.count", { n: out.staffIncentives.toApprove.n })}
                    amount={out.staffIncentives.toApprove.amountPaise}
                    href="/team?tab=incentives"
                  />
                  <MoneyRow
                    testId="owed-incentives-pay"
                    label={t("moneyOut.incentivesPay")}
                    sub={t("moneyOut.count", { n: out.staffIncentives.toPay.n })}
                    amount={out.staffIncentives.toPay.amountPaise}
                    href="/team?tab=incentives"
                  />
                </>
              ) : null}
            </ul>
          </Card>
        ) : null}
      </div>

      {/* Team this month. */}
      <Card className="p-5" data-testid="overview-team">
        <SectionTitle title={t("team.title")} href="/team" label={t("links.team")} />
        {d.team.length === 0 ? (
          <p className="text-ink-muted text-[14px]">{t("team.empty")}</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-ink-muted border-line border-b text-left text-[12px]">
                    <th className="py-2 pr-3 font-medium">{t("team.person")}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t("team.open")}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t("team.new")}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t("team.waiting")}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t("team.overdue")}</th>
                    {d.team[0]?.visitsDone !== null ? (
                      <th className="py-2 pr-3 text-right font-medium">{t("team.visits")}</th>
                    ) : null}
                    {d.can.bookings ? (
                      <>
                        <th className="py-2 pr-3 text-right font-medium">{t("team.bookings")}</th>
                        <th className="w-56 py-2 font-medium">{t("team.value")}</th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {d.team.map((p) => (
                    <tr
                      key={p.userId}
                      className="border-line hover:bg-brand-50/60 border-b transition-colors last:border-0"
                      data-testid="team-row"
                    >
                      <td className="py-2.5 pr-3">
                        <span className="flex items-center gap-2.5">
                          <span
                            aria-hidden
                            className="bg-brand-100 text-brand-800 flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
                          >
                            {p.name
                              .split(" ")
                              .map((x) => x[0])
                              .slice(0, 2)
                              .join("")}
                          </span>
                          <span>
                            <span className="text-ink block font-medium">{p.name}</span>
                            <span className="text-ink-muted block text-[11px]">{tr(p.role)}</span>
                          </span>
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{p.openLeads}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{p.newLeads}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {p.waiting ? <StatusChip tone="rose">{p.waiting}</StatusChip> : 0}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {p.overdueTasks ? (
                          <StatusChip tone="amber">{p.overdueTasks}</StatusChip>
                        ) : (
                          0
                        )}
                      </td>
                      {p.visitsDone !== null ? (
                        <td className="py-2.5 pr-3 text-right tabular-nums">{p.visitsDone}</td>
                      ) : null}
                      {p.bookings !== null ? (
                        <>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{p.bookings}</td>
                          <td className="py-2.5">
                            <span className="flex items-center gap-2">
                              <span className="bg-brand-50 h-2 flex-1 overflow-hidden rounded-full">
                                <span
                                  className="bg-brand-600 block h-full rounded-full"
                                  style={{
                                    width: `${Math.max(
                                      rupees(p.valuePaise) > 0 ? 3 : 0,
                                      (rupees(p.valuePaise) / teamMax) * 100,
                                    )}%`,
                                  }}
                                />
                              </span>
                              <span className="text-brand-900 w-20 text-right font-semibold tabular-nums">
                                {inr(p.valuePaise ?? "0")}
                              </span>
                            </span>
                          </td>
                        </>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="space-y-2 md:hidden">
              {d.team.map((p) => (
                <li key={p.userId} className="glass-inset rounded-xl p-3" data-testid="team-card">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-ink text-[14px] font-medium">{p.name}</span>
                    {p.bookings !== null ? (
                      <span className="text-brand-900 text-[14px] font-semibold tabular-nums">
                        {p.bookings} · {inr(p.valuePaise ?? "0")}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-ink-muted mt-1 text-[12px]">
                    {t("team.open")} {p.openLeads} · {t("team.new")} {p.newLeads}
                    {p.visitsDone !== null ? ` · ${t("team.visits")} ${p.visitsDone}` : ""}
                  </p>
                  {p.waiting || p.overdueTasks ? (
                    <p className="mt-1.5 flex flex-wrap gap-1.5 text-[12px]">
                      {p.waiting ? (
                        <StatusChip tone="rose">
                          {t("team.waiting")} {p.waiting}
                        </StatusChip>
                      ) : null}
                      {p.overdueTasks ? (
                        <StatusChip tone="amber">
                          {t("team.overdue")} {p.overdueTasks}
                        </StatusChip>
                      ) : null}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}

/** /design sample: the hero band and a KPI tile. */
export function OverviewSample() {
  return (
    <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
      <div className="glass-dark rounded-[22px] p-6 text-white">
        <p className="text-mint text-[13px] font-medium">Dec so far</p>
        <p className="mt-2 text-[40px] leading-none font-semibold tracking-tight tabular-nums">
          ₹4.76 Cr
        </p>
        <p className="mt-2 text-[15px] text-white/80">3 bookings · ₹11.42 L brokerage</p>
        <Sparkline
          onDark
          className="mt-4 h-12"
          values={[2, 3, 1, 4, 3, 5, 4, 6, 5, 7, 6, 8]}
          label="Sample trend"
        />
      </div>
      <Card className="p-4">
        <p className="text-ink-muted text-[12px] font-medium">Bookings</p>
        <p className="text-brand-900 mt-1 text-[22px] font-semibold tabular-nums">4</p>
        <span className="bg-brand-50 text-brand-700 mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium">
          <ArrowUpRight className="size-3.5" aria-hidden /> Up from 3
        </span>
        <Sparkline
          className="mt-3"
          values={[1, 2, 1, 3, 2, 4, 3, 2, 4, 3, 5, 4]}
          label="Sample bookings trend"
        />
      </Card>
    </div>
  );
}
