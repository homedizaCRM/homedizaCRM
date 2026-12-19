import { serverT } from "@/server/i18n";
import { record } from "@/server/audit";
import { csvResponse, istStamp } from "@/server/domain/export-response";
import { csvRow, leadExportInput, leadExportRows, toCsv, watermark } from "@/server/domain/exports";
import { defineRoute } from "@/server/ops/route";
import { ForbiddenError } from "@/server/ops/errors";
import { canExport } from "@/server/policy";
import { LEAD_SOURCES } from "@/lib/lead-options";

export const dynamic = "force-dynamic";

/**
 * The leads you can see, as CSV (max 5,000 rows). Needs export.run and lead.export. Phones stay
 * masked unless you may reveal them; no email, PAN or Aadhaar. Watermarked, rate-limited, audited.
 */
export const GET = defineRoute({
  name: "leads.export",
  method: "GET",
  auth: "tenant",
  permission: "export.run",
  input: leadExportInput,
  probe: (b) => [{ view: "all" }, { view: "open", ownerId: b.ownerUserId }],
  rateLimit: { limit: 10, windowSeconds: 3600 },
  handler: async ({ input, ctx, tx, actor }) => {
    if (!canExport(ctx, "leads")) throw new ForbiddenError();
    const t = serverT();
    const out = await leadExportRows(tx, ctx, input, {
      name: t("leads.export.cols.name"),
      phone: t("leads.export.cols.phone"),
      stage: t("leads.export.cols.stage"),
      source: t("leads.export.cols.source"),
      owner: t("leads.export.cols.owner"),
      budgetMin: t("leads.export.cols.budgetMin"),
      budgetMax: t("leads.export.cols.budgetMax"),
      bhk: t("leads.export.cols.bhk"),
      localities: t("leads.export.cols.localities"),
      created: t("leads.export.cols.created"),
      yes: t("reports.yes"),
      no: t("reports.no"),
      sources: Object.fromEntries(LEAD_SOURCES.map((s) => [s, t(`leads.sources.${s}`)])),
    });
    const labels = {
      title: t("leads.export.title"),
      by: (v: { name: string; email: string; at: string }) => t("reports.export.by", v),
      confidential: t("reports.export.confidential"),
    };
    const mark = watermark(ctx, labels);
    const lines = [
      ...mark,
      ...(out.truncated ? [csvRow([t("leads.export.truncated")])] : []),
      "",
      out.header,
      ...out.body,
      "",
      mark[1]!,
    ];
    await record(tx, actor, {
      action: "export.run",
      entityType: "lead",
      entityId: null,
      after: {
        entity: "leads",
        view: input.view,
        filtered: Boolean(input.stageId || input.ownerId || input.source || input.from || input.to),
        rows: out.count,
        truncated: out.truncated,
      },
    });
    return csvResponse(toCsv(lines), `leads-${istStamp()}.csv`);
  },
});
