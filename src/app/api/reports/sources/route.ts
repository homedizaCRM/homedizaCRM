import { serverT } from "@/server/i18n";
import { record } from "@/server/audit";
import { csvResponse, istStamp } from "@/server/domain/export-response";
import { csvRow, toCsv, watermark } from "@/server/domain/exports";
import { dashboardInput } from "@/server/domain/reports";
import { sourceQuality } from "@/server/domain/source-quality";
import { defineRoute } from "@/server/ops/route";
import { ForbiddenError } from "@/server/ops/errors";
import { can, canExport } from "@/server/policy";
import { formatINRFull } from "@/lib/format";
import { minutesLabel, pct } from "@/lib/source-quality";

export const dynamic = "force-dynamic";

/**
 * Lead source quality as CSV: the same in-scope numbers as the screen (money only for firm-wide
 * viewers). Needs export.run plus report.read and lead.read. Watermarked, rate-limited, audited.
 */
export const GET = defineRoute({
  name: "reports.sourcesExport",
  method: "GET",
  auth: "tenant",
  permission: "export.run",
  input: dashboardInput,
  probe: () => ({ period: "fy" }),
  rateLimit: { limit: 20, windowSeconds: 3600 },
  handler: async ({ input, ctx, tx, actor }) => {
    if (!canExport(ctx, "report") || !can(ctx, "lead.read")) throw new ForbiddenError();
    const r = await sourceQuality(tx, ctx, input.period);
    const t = serverT();
    const money = r.can.money;
    const rate = (n: number, of: number) => {
      const p = pct(n, of);
      return p === null ? "" : `${p}%`;
    };
    const inr = (p: string | null) => (p === null ? "" : formatINRFull(BigInt(p)));
    const per = (p: string | null, n: number) =>
      p === null || n === 0 || BigInt(p) === 0n ? "" : formatINRFull(BigInt(p) / BigInt(n));
    const mark = watermark(ctx, {
      title: t("sourceQuality.export.title", { from: r.period.from, to: r.period.to }),
      by: (v) => t("reports.export.by", v),
      confidential: t("reports.export.confidential"),
    });
    const c = (k: string) => t(`sourceQuality.cols.${k}`);
    const lines = [
      ...mark,
      "",
      csvRow([
        c("source"),
        c("subSource"),
        c("leads"),
        c("reached"),
        c("reachedRate"),
        c("onTime"),
        c("median"),
        c("visited"),
        c("visitRate"),
        c("booked"),
        c("bookRate"),
        c("lost"),
        c("unreachable"),
        c("topLost"),
        ...(money ? [c("spend"), c("perLead"), c("perBooking"), c("brokerage")] : []),
      ]),
      ...r.sources.flatMap((s) =>
        [s, ...s.lines].map((l, i) =>
          csvRow([
            t(`leads.sources.${l.source}`),
            i === 0 ? "" : l.label,
            l.leads,
            l.reached,
            rate(l.reached, l.leads),
            rate(l.onTime, l.withSla),
            i === 0 ? minutesLabel(l.medianMinutes) : "",
            l.visited,
            rate(l.visited, l.leads),
            l.booked,
            rate(l.booked, l.leads),
            l.lost,
            l.unreachable,
            l.topLostReason ? t(`winback.lost.reasons.${l.topLostReason}`) : "",
            ...(money
              ? [
                  inr(l.spendPaise),
                  per(l.spendPaise, l.leads),
                  per(l.spendPaise, l.booked),
                  inr(l.brokeragePaise),
                ]
              : []),
          ]),
        ),
      ),
      "",
      mark[1]!,
    ];
    await record(tx, actor, {
      action: "export.run",
      entityType: "report",
      entityId: null,
      after: { report: "lead_sources", period: input.period, rows: r.sources.length },
    });
    return csvResponse(toCsv(lines), `lead-sources-${istStamp()}.csv`);
  },
});
