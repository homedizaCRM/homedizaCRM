import { Download, Wallet } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { HeroBand, SectionTitle, ValueBar } from "@/components/analytics/blocks";
import { IncomeCostColumns } from "@/components/analytics/charts";
import { EmptyState, PageHeader } from "@/components/crm/blocks";
import { ExpensesPanel } from "@/components/finance/expenses";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can, canExport, canSeeExpenses } from "@/server/policy";
import { expenseListQuery, profitQuery, type ProfitData } from "@/server/queries/finance";
import { cn } from "@/lib/cn";
import { AUTO_COSTS, EXPENSE_CATEGORIES, INCOME_LINES } from "@/lib/finance";
import { formatINR, formatINRFull, formatMonth, istDateKey } from "@/lib/format";

export const metadata = { title: "Profit" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const shortMonth = (m: string) => formatMonth(m).split(" ")[0]!.slice(0, 3);
const num = (p: bigint) => Number(p) / 100;
const abs = (p: bigint) => (p < 0n ? -p : p);

export default async function FinancePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await load(() => getTenantContext());
  const t = await getTranslations("finance");
  const tabs = [
    ...(can(ctx, "finance.read") ? (["profit"] as const) : []),
    ...(canSeeExpenses(ctx) ? (["expenses"] as const) : []),
  ];
  const tab = tabs.find((x) => x === one(sp.tab)) ?? tabs[0];
  const today = istDateKey(new Date());
  const pill = (active: boolean) =>
    cn(
      "focus-visible:ring-brand-600 inline-flex h-10 min-w-24 shrink-0 items-center justify-center rounded-full px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
      active ? "bg-brand-900 text-white shadow" : "text-ink-soft hover:text-brand-900",
    );
  const header = (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {tabs.length > 1 ? (
        <nav
          aria-label={t("title")}
          className="glass-inset mb-5 inline-flex max-w-full overflow-x-auto rounded-full p-1"
        >
          {tabs.map((k) => (
            <Link
              key={k}
              href={k === tabs[0] ? "/finance" : `/finance?tab=${k}`}
              aria-current={k === tab ? "page" : undefined}
              className={pill(k === tab)}
            >
              {t(`tabs.${k}`)}
            </Link>
          ))}
        </nav>
      ) : null}
    </>
  );

  if (!tab)
    return (
      <>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <EmptyState icon={Wallet} title={t("noAccess")} />
      </>
    );

  if (tab === "expenses") {
    const m = one(sp.month);
    const month =
      m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m <= today.slice(0, 7) ? m : today.slice(0, 7);
    const d = await load(() => expenseListQuery.run({ month }));
    return (
      <>
        {header}
        <ExpensesPanel d={d} today={today} />
      </>
    );
  }

  const p = await load(() => profitQuery.run({ fy: one(sp.fy) ?? null }));
  return (
    <>
      {header}
      <ProfitView p={p} canExport={canExport(ctx, "expenses")} pill={pill} />
    </>
  );
}

async function ProfitView({
  p,
  canExport,
  pill,
}: {
  p: ProfitData;
  canExport: boolean;
  pill: (active: boolean) => string;
}) {
  const t = await getTranslations("finance");
  const tc = await getTranslations("finance.category");
  const loss = p.profitPaise < 0n;
  const expensesTotal = EXPENSE_CATEGORIES.reduce((s, c) => s + p.expensesByCategory[c], 0n);
  const costRows = [
    ...EXPENSE_CATEGORIES.filter((c) => p.expensesByCategory[c] > 0n).map((c) => ({
      key: c,
      label: tc(c),
      value: p.expensesByCategory[c],
    })),
    ...AUTO_COSTS.filter((c) => p.autoCosts[c] > 0n).map((c) => ({
      key: c,
      label: t(`costs.${c}`),
      value: p.autoCosts[c],
      auto: true,
    })),
  ].sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
  const maxCost = costRows[0]?.value ?? 0n;
  const maxLine = INCOME_LINES.reduce(
    (m, l) => (p.incomeByLine[l] > m ? p.incomeByLine[l] : m),
    0n,
  );
  const lineOf = (v: bigint) =>
    v < 0n
      ? t("chart.lossLine", { value: formatINR(-v) })
      : t("chart.profitLine", { value: formatINR(v) });

  return (
    <div className="space-y-6" data-testid="profit-view">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label={t("fy")} className="flex flex-wrap gap-2">
          {p.years.map((y, i) => (
            <Link
              key={y}
              href={i === 0 ? "/finance" : `/finance?fy=${y}`}
              aria-current={y === p.fy ? "page" : undefined}
              className={cn(pill(y === p.fy), y !== p.fy && "glass-inset")}
            >
              {t("fyLabel", { fy: y })}
            </Link>
          ))}
        </nav>
        {canExport ? (
          <a
            href={`/api/finance/expenses/export?fy=${p.fy}`}
            className={cn(buttonVariants({ variant: "outline" }), "ml-auto")}
            data-testid="expenses-export"
          >
            <Download aria-hidden /> {t("export")}
          </a>
        ) : null}
      </div>

      <HeroBand
        testId="profit-hero"
        eyebrow={p.upTo ? t("hero.eyebrowSoFar", { fy: p.fy }) : t("hero.eyebrow", { fy: p.fy })}
        value={
          <span data-testid="profit-value">
            {loss
              ? `${t("hero.loss")} ${formatINRFull(-p.profitPaise)}`
              : formatINRFull(p.profitPaise)}
          </span>
        }
        sub={
          p.margin === null
            ? t("hero.noIncome")
            : loss
              ? t("hero.lossSub")
              : t("hero.margin", { value: p.margin })
        }
        stats={[
          { key: "income", label: t("hero.income"), value: formatINR(p.incomePaise) },
          { key: "costs", label: t("hero.costs"), value: formatINR(p.costsPaise) },
          { key: "received", label: t("hero.received"), value: formatINR(p.receivedPaise) },
          {
            key: "last",
            label: p.upTo ? t("hero.lastSame") : t("hero.lastFull", { fy: p.lastYear.fy }),
            value:
              p.lastYear.profitPaise < 0n
                ? `${t("hero.loss")} ${formatINR(-p.lastYear.profitPaise)}`
                : formatINR(p.lastYear.profitPaise),
          },
        ]}
      />

      <Card>
        <CardBody>
          <SectionTitle title={t("chart.title")} sub={t("basis")} />
          <IncomeCostColumns
            ariaLabel={t("chart.aria", { fy: p.fy })}
            incomeLabel={t("chart.income")}
            costsLabel={t("chart.costs")}
            points={p.months.map((m) => ({
              key: m.month,
              label: shortMonth(m.month),
              income: num(m.income),
              costs: num(m.costs),
              lines: [
                t("chart.incomeLine", { value: formatINR(m.income) }),
                t("chart.costsLine", { value: formatINR(m.costs) }),
                lineOf(m.profit),
              ],
            }))}
          />
          <details className="mt-4">
            <summary className="text-brand-800 focus-visible:ring-brand-600 inline-flex min-h-10 cursor-pointer items-center rounded-xl text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none">
              {t("table.show")}
            </summary>
            <div className="relative mt-2 overflow-x-auto">
              <table className="w-full text-[13px] tabular-nums" data-testid="profit-table">
                <thead className="text-ink-muted text-left text-[12px]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">{t("table.month")}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t("table.income")}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t("table.costs")}</th>
                    <th className="py-2 text-right font-medium">{t("table.profit")}</th>
                  </tr>
                </thead>
                <tbody>
                  {p.months.map((m) => (
                    <tr key={m.month} className="border-line border-t">
                      <td className="text-ink-soft py-2 pr-3">{formatMonth(m.month)}</td>
                      <td className="py-2 pr-3 text-right">{formatINRFull(m.income)}</td>
                      <td className="py-2 pr-3 text-right">{formatINRFull(m.costs)}</td>
                      <td
                        className={cn(
                          "py-2 text-right font-medium",
                          m.profit < 0n ? "text-rose-700" : "text-brand-900",
                        )}
                      >
                        {m.profit < 0n ? `−${formatINRFull(-m.profit)}` : formatINRFull(m.profit)}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-line border-t font-semibold">
                    <td className="py-2 pr-3">{t("table.total")}</td>
                    <td className="py-2 pr-3 text-right">{formatINRFull(p.incomePaise)}</td>
                    <td className="py-2 pr-3 text-right">{formatINRFull(p.costsPaise)}</td>
                    <td
                      className={cn("py-2 text-right", loss ? "text-rose-700" : "text-brand-900")}
                    >
                      {loss ? `−${formatINRFull(-p.profitPaise)}` : formatINRFull(p.profitPaise)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
        </CardBody>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardBody>
            <SectionTitle title={t("lines.title")} />
            {p.incomePaise > 0n ? (
              <ul className="space-y-3 text-[14px]" data-testid="income-lines">
                {INCOME_LINES.filter((l) => p.incomeByLine[l] > 0n).map((l) => (
                  <li key={l}>
                    <p className="text-ink-soft mb-1">{t(`lines.${l}`)}</p>
                    <ValueBar
                      value={num(p.incomeByLine[l])}
                      max={num(maxLine)}
                      display={formatINR(p.incomeByLine[l])}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-muted text-[14px]">{t("lines.empty")}</p>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <SectionTitle
              title={t("costs.title")}
              sub={`${t("costs.manual")}: ${formatINR(expensesTotal)} · ${t("costs.auto")}: ${formatINR(p.costsPaise - expensesTotal)}`}
            />
            {costRows.length ? (
              <ul className="space-y-3 text-[14px]" data-testid="cost-lines">
                {costRows.map((c) => (
                  <li key={c.key}>
                    <p className="text-ink-soft mb-1">
                      {c.label}
                      {"auto" in c ? (
                        <span className="text-ink-muted ml-2 text-[11px]">{t("costs.auto")}</span>
                      ) : null}
                    </p>
                    <ValueBar
                      value={num(c.value)}
                      max={num(maxCost)}
                      display={formatINR(c.value)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-muted text-[14px]">{t("costs.empty")}</p>
            )}
          </CardBody>
        </Card>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardBody>
            <SectionTitle title={t("projects.title")} sub={t("projects.hint")} />
            {p.projects.length ? (
              <div className="relative overflow-x-auto">
                <table className="w-full text-[14px] tabular-nums" data-testid="project-profit">
                  <thead className="text-ink-muted text-left text-[12px]">
                    <tr>
                      <th className="py-2 pr-3 font-medium">{t("projects.project")}</th>
                      <th className="py-2 pr-3 text-right font-medium">{t("projects.income")}</th>
                      <th className="py-2 pr-3 text-right font-medium">{t("projects.costs")}</th>
                      <th className="py-2 text-right font-medium">{t("projects.profit")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.projects.map((r) => (
                      <tr key={r.id} className="border-line border-t">
                        <td className="text-ink py-2 pr-3">{r.name}</td>
                        <td className="py-2 pr-3 text-right">{formatINR(r.incomePaise)}</td>
                        <td className="py-2 pr-3 text-right">{formatINR(r.costsPaise)}</td>
                        <td
                          className={cn(
                            "py-2 text-right font-semibold",
                            r.profitPaise < 0n ? "text-rose-700" : "text-brand-900",
                          )}
                        >
                          {r.profitPaise < 0n
                            ? `−${formatINR(abs(r.profitPaise))}`
                            : formatINR(r.profitPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-ink-muted text-[14px]">{t("projects.empty")}</p>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <SectionTitle title={t("gst.title")} sub={t("gst.hint")} />
            <dl className="space-y-2 text-[14px] tabular-nums">
              <div className="flex justify-between gap-3">
                <dt className="text-ink-soft">{t("gst.collected")}</dt>
                <dd className="text-ink font-medium">{formatINRFull(p.gst.collectedPaise)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-soft">{t("gst.paid")}</dt>
                <dd className="text-ink font-medium">{formatINRFull(p.gst.paidPaise)}</dd>
              </div>
              <div className="border-line flex justify-between gap-3 border-t pt-2">
                <dt className="text-ink-soft">{t("gst.net")}</dt>
                <dd className="text-brand-900 font-semibold">
                  {p.gst.collectedPaise < p.gst.paidPaise
                    ? `−${formatINRFull(p.gst.paidPaise - p.gst.collectedPaise)}`
                    : formatINRFull(p.gst.collectedPaise - p.gst.paidPaise)}
                </dd>
              </div>
            </dl>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
