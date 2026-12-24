import { z } from "zod";
import { serverT } from "@/server/i18n";
import { record } from "@/server/audit";
import { expenseRows } from "@/server/domain/finance";
import { csvResponse, istStamp } from "@/server/domain/export-response";
import { csvRow, toCsv, watermark } from "@/server/domain/exports";
import { defineRoute } from "@/server/ops/route";
import { ForbiddenError } from "@/server/ops/errors";
import { canExport } from "@/server/policy";
import { fyBounds, isFy } from "@/lib/finance";
import { financialYear, formatDate, formatINRFull, istDateKey } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * M47: a financial year's expenses as CSV for the firm's CA, with the GST in each (input credit)
 * shown apart. Needs export.run plus expense.manage or finance.read; watermarked, rate-limited and
 * audited.
 */
export const GET = defineRoute({
  name: "finance.expenses.export",
  method: "GET",
  auth: "tenant",
  permission: "export.run",
  input: z.object({ fy: z.string().max(7).optional() }),
  probe: () => ({}),
  rateLimit: { limit: 20, windowSeconds: 3600 },
  handler: async ({ ctx, tx, actor, input }) => {
    if (!canExport(ctx, "expenses")) throw new ForbiddenError();
    const fy = input.fy && isFy(input.fy) ? input.fy : financialYear(istDateKey(new Date()));
    const [from, to] = fyBounds(fy);
    const rows = (await expenseRows(tx, ctx, from, to)).reverse();
    const t = serverT();
    const k = (key: string, values?: Record<string, string | number>) =>
      t(`finance.exportCsv.${key}`, values);
    const marks = watermark(ctx, {
      title: k("title", { fy }),
      by: (x) => t("reports.export.by", x),
      confidential: t("reports.export.confidential"),
    });
    const sum = (f: (r: (typeof rows)[number]) => bigint) => rows.reduce((s, r) => s + f(r), 0n);
    const lines = [
      ...marks,
      "",
      csvRow([
        k("col.date"),
        k("col.category"),
        k("col.paidTo"),
        k("col.project"),
        k("col.mode"),
        k("col.reference"),
        k("col.amount"),
        k("col.gst"),
        k("col.net"),
        k("col.bills"),
      ]),
      ...rows.map((r) =>
        csvRow([
          formatDate(r.spentOn),
          t(`finance.category.${r.category}`),
          r.paidTo ?? "",
          r.projectName ?? "",
          t(`bookings.modes.${r.mode}`),
          r.reference ?? "",
          formatINRFull(r.amountPaise),
          formatINRFull(r.gstPaise),
          formatINRFull(r.amountPaise - r.gstPaise),
          r.bills.length,
        ]),
      ),
      csvRow([
        k("total"),
        "",
        "",
        "",
        "",
        "",
        formatINRFull(sum((r) => r.amountPaise)),
        formatINRFull(sum((r) => r.gstPaise)),
        formatINRFull(sum((r) => r.amountPaise - r.gstPaise)),
      ]),
      "",
      marks[1]!,
    ];
    await record(tx, actor, {
      action: "export.run",
      entityType: "expenses",
      entityId: null,
      after: { fy, rows: rows.length },
    });
    return csvResponse(toCsv(lines), `expenses-${fy}-${istStamp()}.csv`);
  },
});
