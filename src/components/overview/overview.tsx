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
import { Card } from "@/components/ui/card";
import type { OverviewData } from "@/server/queries/overview";
import { cn } from "@/lib/cn";
import { formatDate, formatINR } from "@/lib/format";
import { WARNING_LINKS } from "@/lib/overview";
import { HBars } from "@/components/reports/bars";

const inr = (p: string) => formatINR(BigInt(p));
const linkCls =
  "focus-visible:ring-brand-600 rounded-xl focus-visible:ring-2 focus-visible:outline-none";

function SectionTitle({
  children,
  href,
  label,
}: {
  children: string;
  href?: string;
  label?: string;
}) {
  return (
    <div className="mb-4 flex items-baseline justify-between gap-3">
      <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{children}</h2>
      {href && label ? (
        <Link
          href={href}
          className={cn(
            "text-brand-700 hover:text-brand-900 inline-flex min-h-10 items-center gap-1 px-1 text-[13px] font-medium",
            linkCls,
          )}
        >
          {label} <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

/** A KPI with the change against the same days last month (words, not colour alone). */
async function MonthTile({
  label,
  now,
  before,
  display,
  beforeDisplay,
  target,
  testId,
}: {
  label: string;
  now: number;
  before: number;
  display: string;
  /** Last month's figure as shown, e.g. "3" or "₹1.2 Cr". */
  beforeDisplay: string;
  target?: { value: number; display: string } | null;
  testId: string;
}) {
  const t = await getTranslations("overview.month");
  const Icon: LucideIcon | null =
    now === before ? null : now > before ? ArrowUpRight : ArrowDownRight;
  return (
    <Card className="p-4" data-testid={testId}>
      <p className="text-ink-muted text-[12px] font-medium">{label}</p>
      <p className="text-brand-900 mt-1 text-[22px] font-semibold tabular-nums">{display}</p>
      <p
        className={cn(
          "mt-1 inline-flex items-center gap-1 text-[12px]",
          now === before ? "text-ink-muted" : now > before ? "text-brand-700" : "text-rose-700",
        )}
      >
        {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
        {now === before
          ? t("same")
          : now > before
            ? t("up", { before: beforeDisplay })
            : t("down", { before: beforeDisplay })}
      </p>
      {target && target.value > 0 ? (
        <p className="text-ink-muted mt-0.5 text-[12px]">
          {t("ofTarget", { value: Math.round((now / target.value) * 100) })} ·{" "}
          {t("target", { value: target.display })}
        </p>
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
  const zero = BigInt(amount) === 0n;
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
  const tm = d.thisMonth;
  const lm = d.lastMonth;
  const warnings = d.warnings.filter((w) => w.n > 0);
  const out = d.moneyOut;
  const anyOut = out.partnerPayouts || out.referralRewards || out.staffIncentives;

  return (
    <div className="space-y-6" data-testid="overview">
      <p className="text-ink-muted text-[13px]">
        {t("asOf", { date: formatDate(d.today), day: d.day })}
      </p>

      {/* Needs attention first: it is what the owner acts on. */}
      <Card className="p-5" data-testid="overview-warnings">
        <SectionTitle>{t("warnings.title")}</SectionTitle>
        {warnings.length === 0 ? (
          <p className="text-ink inline-flex items-center gap-2 text-[15px]">
            <CheckCircle2 className="text-brand-600 size-4" aria-hidden /> {t("warnings.allClear")}
          </p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {warnings.map((w) => (
              <li key={w.key}>
                <Link
                  href={WARNING_LINKS[w.key]}
                  data-testid={`warning-${w.key}`}
                  className={cn(
                    "glass-inset flex min-h-14 items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-white",
                    linkCls,
                  )}
                >
                  <AlertTriangle className="size-4 shrink-0 text-amber-600" aria-hidden />
                  <span className="text-ink min-w-0 flex-1 text-[14px]">
                    {t(`warnings.${w.key}`, { n: w.n })}
                  </span>
                  <span className="text-brand-700 shrink-0 text-[12px] font-medium">
                    {t("warnings.see")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <section aria-labelledby="ov-month">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="ov-month" className="text-brand-900 text-xl font-semibold tracking-tight">
            {t("month.title")}
          </h2>
          <p className="text-ink-muted text-[12px]">{t("month.vsLast")}</p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <MonthTile
            testId="tile-leads"
            label={t("month.newLeads")}
            now={tm.newLeads}
            before={lm.newLeads}
            display={String(tm.newLeads)}
            beforeDisplay={String(lm.newLeads)}
          />
          {tm.visitsDone !== null ? (
            <MonthTile
              testId="tile-visits"
              label={t("month.visitsDone")}
              now={tm.visitsDone}
              before={lm.visitsDone ?? 0}
              display={String(tm.visitsDone)}
              beforeDisplay={String(lm.visitsDone ?? 0)}
              target={
                d.target ? { value: d.target.visits, display: String(d.target.visits) } : null
              }
            />
          ) : null}
          {tm.bookings !== null ? (
            <>
              <MonthTile
                testId="tile-bookings"
                label={t("month.bookings")}
                now={tm.bookings}
                before={lm.bookings ?? 0}
                display={String(tm.bookings)}
                beforeDisplay={String(lm.bookings ?? 0)}
                target={
                  d.target ? { value: d.target.bookings, display: String(d.target.bookings) } : null
                }
              />
              <MonthTile
                testId="tile-value"
                label={t("month.value")}
                now={Number(BigInt(tm.valuePaise ?? "0") / 100n)}
                before={Number(BigInt(lm.valuePaise ?? "0") / 100n)}
                display={inr(tm.valuePaise ?? "0")}
                beforeDisplay={inr(lm.valuePaise ?? "0")}
                target={
                  d.target && BigInt(d.target.valuePaise) > 0n
                    ? {
                        value: Number(BigInt(d.target.valuePaise) / 100n),
                        display: inr(d.target.valuePaise),
                      }
                    : null
                }
              />
              <MonthTile
                testId="tile-brokerage"
                label={t("month.brokerage")}
                now={Number(BigInt(tm.brokeragePaise ?? "0") / 100n)}
                before={Number(BigInt(lm.brokeragePaise ?? "0") / 100n)}
                display={inr(tm.brokeragePaise ?? "0")}
                beforeDisplay={inr(lm.brokeragePaise ?? "0")}
              />
            </>
          ) : null}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5" data-testid="overview-pipeline">
          <SectionTitle href="/leads" label={t("links.leads")}>
            {t("pipeline.title")}
          </SectionTitle>
          <dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { k: "open", v: String(d.pipeline.openLeads) },
              { k: "hot", v: String(d.pipeline.hot) },
              { k: "budget", v: inr(d.pipeline.budgetPaise), title: t("pipeline.budgetHint") },
              { k: "unassigned", v: String(d.pipeline.unassigned) },
            ].map((x) => (
              <div key={x.k} title={x.title}>
                <dt className="text-ink-muted text-[12px]">{t(`pipeline.${x.k}`)}</dt>
                <dd className="text-brand-900 text-[20px] font-semibold tabular-nums">{x.v}</dd>
              </div>
            ))}
          </dl>
          <HBars
            ariaLabel={t("pipeline.stagesLabel")}
            rows={d.pipeline.stages.map((s) => ({
              key: s.name,
              label: s.name,
              value: s.n,
              display: `${s.n} · ${inr(s.budgetPaise)}`,
            }))}
          />
          {d.pipeline.onHold && d.pipeline.onHold.n > 0 ? (
            <p className="text-ink-soft mt-4 flex items-center gap-2 text-[13px]">
              <StatusChip tone="amber">{d.pipeline.onHold.n}</StatusChip>
              {t("pipeline.onHold")} · {inr(d.pipeline.onHold.valuePaise)}
            </p>
          ) : null}
        </Card>

        <div className="space-y-6">
          {d.moneyIn.buyerPayments || d.moneyIn.brokerage ? (
            <Card className="p-5" data-testid="overview-money-in">
              <SectionTitle>{t("moneyIn.title")}</SectionTitle>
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
            </Card>
          ) : null}

          {anyOut ? (
            <Card className="p-5" data-testid="overview-money-out">
              <SectionTitle>{t("moneyOut.title")}</SectionTitle>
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
      </div>

      <Card className="p-5" data-testid="overview-team">
        <SectionTitle href="/team" label={t("links.team")}>
          {t("team.title")}
        </SectionTitle>
        {d.team.length === 0 ? (
          <p className="text-ink-muted text-[14px]">{t("team.empty")}</p>
        ) : (
          <>
            {/* Desktop table: plain, no blur. */}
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
                        <th className="py-2 text-right font-medium">{t("team.value")}</th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {d.team.map((p) => (
                    <tr
                      key={p.userId}
                      className="border-line border-b last:border-0"
                      data-testid="team-row"
                    >
                      <td className="py-2.5 pr-3">
                        <span className="text-ink font-medium">{p.name}</span>
                        <span className="text-ink-muted ml-2 text-[12px]">{tr(p.role)}</span>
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
                          <td className="text-brand-900 py-2.5 text-right font-semibold tabular-nums">
                            {inr(p.valuePaise ?? "0")}
                          </td>
                        </>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Phones: one line per person. */}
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

/** /design sample: a month tile and a warning line. */
export function OverviewSample() {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Card className="p-4">
        <p className="text-ink-muted text-[12px] font-medium">Bookings</p>
        <p className="text-brand-900 mt-1 text-[22px] font-semibold tabular-nums">4</p>
        <p className="text-brand-700 mt-1 inline-flex items-center gap-1 text-[12px]">
          <ArrowUpRight className="size-3.5" aria-hidden /> Up from 3
        </p>
        <p className="text-ink-muted mt-0.5 text-[12px]">67% of target · Target 6</p>
      </Card>
      <div className="glass-inset flex min-h-14 items-center gap-3 rounded-xl px-3 py-2">
        <AlertTriangle className="size-4 shrink-0 text-amber-600" aria-hidden />
        <span className="text-ink flex-1 text-[14px]">
          3 new leads still waiting for a first call past the target time
        </span>
        <span className="text-brand-700 text-[12px] font-medium">See them</span>
      </div>
    </div>
  );
}
