import { serverT } from "@/server/i18n";
import { record } from "@/server/audit";
import { csvResponse, istStamp } from "@/server/domain/export-response";
import { csvRow, toCsv, watermark } from "@/server/domain/exports";
import { reportSpec, runReport } from "@/server/domain/reports";
import { defineRoute } from "@/server/ops/route";
import { ForbiddenError } from "@/server/ops/errors";
import { canExport } from "@/server/policy";
import { formatINRFull } from "@/lib/format";
import { reportRowLabel } from "@/lib/report-labels";

export const dynamic = "force-dynamic";

/**
 * A report as CSV. Needs export.run plus report.read and the report's entity permission; the rows
 * are the same in-scope numbers the screen shows. Watermarked, rate-limited and audited.
 */
export const GET = defineRoute({
  name: "reports.export",
  method: "GET",
  auth: "tenant",
  permission: "export.run",
  input: reportSpec,
  probe: () => ({ entity: "leads", groupBy: "stage" }),
  rateLimit: { limit: 20, windowSeconds: 3600 },
  handler: async ({ input, ctx, tx, actor }) => {
    if (!canExport(ctx, "report")) throw new ForbiddenError();
    const result = await runReport(tx, ctx, input);
    const t = serverT();
    const money = input.measure !== "count";
    const lines = [
      ...watermark(ctx, {
        title: t("reports.export.title", { name: t(`reports.entities.${input.entity}`) }),
        by: (v) => t("reports.export.by", v),
        confidential: t("reports.export.confidential"),
      }),
      "",
      csvRow([
        t(`reports.groupBy.${input.groupBy.startsWith("custom:") ? "custom" : input.groupBy}`),
        t("reports.measures.count"),
        ...(money ? [t(`reports.measures.${input.measure}`)] : []),
      ]),
      ...result.rows.map((r) =>
        csvRow([
          reportRowLabel(r, result.dim, (k) => t(k)),
          r.value,
          ...(money ? [formatINRFull(r.amountPaise)] : []),
        ]),
      ),
      csvRow([
        t("reports.total"),
        result.total,
        ...(money ? [formatINRFull(result.totalPaise)] : []),
      ]),
      "",
      watermark(ctx, {
        title: t("reports.export.title", { name: t(`reports.entities.${input.entity}`) }),
        by: (v) => t("reports.export.by", v),
        confidential: t("reports.export.confidential"),
      })[1]!,
    ];
    await record(tx, actor, {
      action: "export.run",
      entityType: "report",
      entityId: null,
      after: {
        entity: input.entity,
        groupBy: input.groupBy,
        measure: input.measure,
        from: input.from ?? null,
        to: input.to ?? null,
        rows: result.rows.length,
      },
    });
    return csvResponse(toCsv(lines), `report-${input.entity}-${istStamp()}.csv`);
  },
});
