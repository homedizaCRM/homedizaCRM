import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { HBars } from "@/components/reports/bars";
import { Dashboard } from "@/components/reports/dashboard";
import { SourceQuality } from "@/components/reports/source-quality";
import { ReportActions, ReportBuilder, SavedReports } from "@/components/reports/report-builder";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { load } from "@/server/ops/page";
import { dashboardQuery, reportOptions, runReportQuery } from "@/server/queries/reports";
import { sourceQualityQuery } from "@/server/queries/source-quality";
import { cn } from "@/lib/cn";
import { formatINR } from "@/lib/format";
import { reportRowLabel } from "@/lib/report-labels";
import { REPORT_DIMS, reportSpec, type ReportSpec } from "@/lib/report-spec";

export const metadata = { title: "Reports" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);
const TABS = ["dashboard", "sources", "builder", "saved"] as const;
const PERIODS = ["month", "quarter", "fy", "last30"] as const;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const t = await getTranslations("reports");
  const tAll = await getTranslations();
  const tab = TABS.find((x) => x === sp.tab) ?? "dashboard";
  const period = PERIODS.find((p) => p === sp.period) ?? "month";
  // The dashboard starts at the same time as the options instead of after them.
  const dashboard = tab === "dashboard" ? load(() => dashboardQuery.run({ period })) : null;
  dashboard?.catch(() => undefined); // awaited below; this only stops an early failure going unhandled
  const options = await load(() => reportOptions.run({}));

  const nav = (
    <nav
      aria-label={t("title")}
      className="glass-inset mb-5 inline-flex max-w-full overflow-x-auto rounded-full p-1"
    >
      {TABS.map((k) => (
        <Link
          key={k}
          href={k === "dashboard" ? "/reports" : `/reports?tab=${k}`}
          aria-current={k === tab ? "page" : undefined}
          className={cn(
            "focus-visible:ring-brand-600 inline-flex h-10 min-w-24 shrink-0 items-center justify-center rounded-full px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
            k === tab ? "bg-brand-900 text-white shadow" : "text-ink-soft hover:text-brand-900",
          )}
        >
          {t(`tabs.${k}`)}
        </Link>
      ))}
    </nav>
  );
  const header = <PageHeader title={t("title")} description={t("subtitle")} />;

  if (tab === "saved") {
    return (
      <>
        {header}
        {nav}
        <SavedReports rows={options.saved} canShare={options.can.share} />
      </>
    );
  }

  if (tab === "sources") {
    const period = PERIODS.find((p) => p === sp.period) ?? "quarter";
    const d = await load(() => sourceQualityQuery.run({ period }));
    return (
      <>
        {header}
        {nav}
        <SourceQuality d={d} canExport={options.can.exportReport} />
      </>
    );
  }

  if (tab === "builder") {
    const entity = options.entities.find((e) => e === sp.entity) ?? options.entities[0] ?? "leads";
    const parsed = reportSpec.safeParse({
      entity,
      groupBy: one(sp.groupBy) ?? REPORT_DIMS[entity][0],
      measure: one(sp.measure),
      from: one(sp.from),
      to: one(sp.to),
      source: entity === "leads" ? one(sp.source) : undefined,
      ownerId: one(sp.ownerId),
    });
    const spec: ReportSpec = parsed.success
      ? parsed.data
      : { entity, groupBy: REPORT_DIMS[entity][0], measure: "count" };
    const result = options.entities.length
      ? await load(() =>
          runReportQuery
            .run(spec)
            .catch((e: unknown) =>
              (e as { code?: string }).code === "validation"
                ? runReportQuery.run({ entity, groupBy: REPORT_DIMS[entity][0], measure: "count" })
                : Promise.reject(e),
            ),
        )
      : null;
    const money = spec.measure !== "count";
    const customLabel = spec.groupBy.startsWith("custom:")
      ? options.customFields.find((f) => f.key === spec.groupBy.slice(7))?.label
      : undefined;
    return (
      <>
        {header}
        {nav}
        <div className="space-y-6">
          <ReportBuilder key={JSON.stringify(spec)} options={options} spec={spec} />
          {result ? (
            <Card className="p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
                    {t("builder.results")}
                  </h2>
                  <p className="text-ink-muted text-[13px]">
                    {t(`entities.${spec.entity}`)} ·{" "}
                    {customLabel
                      ? t("builder.customGroup", { label: customLabel })
                      : t(`groupBy.${spec.groupBy}`)}{" "}
                    · {t(`measures.${spec.measure}`)}
                  </p>
                </div>
                <ReportActions spec={result.spec} options={options} />
              </div>
              {!result.rows.length ? (
                <p className="text-ink-muted text-[14px]">{t("builder.empty")}</p>
              ) : (
                <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
                  <HBars
                    ariaLabel={t("builder.results")}
                    rows={result.rows.map((r) => {
                      const label = reportRowLabel(r, result.dim, (k) => tAll(k));
                      return {
                        key: r.key || "blank",
                        label,
                        value: money ? Number(r.amountPaise / 100n) : r.value,
                        display: money ? formatINR(r.amountPaise) : r.value.toLocaleString("en-IN"),
                      };
                    })}
                  />
                  <Table>
                    <THead>
                      <TR>
                        <TH>
                          {customLabel ??
                            t(
                              `groupBy.${spec.groupBy.startsWith("custom:") ? "custom" : spec.groupBy}`,
                            )}
                        </TH>
                        <TH className="text-right">{t("measures.count")}</TH>
                        {money ? (
                          <TH className="text-right">{t(`measures.${spec.measure}`)}</TH>
                        ) : null}
                      </TR>
                    </THead>
                    <TBody>
                      {result.rows.map((r) => (
                        <TR key={r.key || "blank"}>
                          <TD>{reportRowLabel(r, result.dim, (k) => tAll(k))}</TD>
                          <TD className="text-right tabular-nums">{r.value}</TD>
                          {money ? (
                            <TD className="text-brand-900 text-right font-semibold tabular-nums">
                              {formatINR(r.amountPaise)}
                            </TD>
                          ) : null}
                        </TR>
                      ))}
                      <TR>
                        <TD className="font-semibold">{t("total")}</TD>
                        <TD className="text-right font-semibold tabular-nums">{result.total}</TD>
                        {money ? (
                          <TD className="text-brand-900 text-right font-semibold tabular-nums">
                            {formatINR(result.totalPaise)}
                          </TD>
                        ) : null}
                      </TR>
                    </TBody>
                  </Table>
                </div>
              )}
              {result.rows.length >= 100 ? (
                <p className="text-ink-muted mt-3 text-[12px]">{t("builder.capped")}</p>
              ) : null}
            </Card>
          ) : null}
        </div>
      </>
    );
  }

  const d = await (dashboard ?? load(() => dashboardQuery.run({ period })));
  return (
    <>
      {header}
      {nav}
      <Dashboard d={d} />
    </>
  );
}
