import { z } from "zod";
import { serverT } from "@/server/i18n";
import { record } from "@/server/audit";
import { collectionsView } from "@/server/domain/collections";
import { csvResponse, istStamp } from "@/server/domain/export-response";
import { csvRow, toCsv, watermark } from "@/server/domain/exports";
import { defineRoute } from "@/server/ops/route";
import { ForbiddenError } from "@/server/ops/errors";
import { canExport } from "@/server/policy";
import { formatDate, formatINRFull } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * Brokerage collections as CSV for the firm's CA: open invoices with their age and follow-up dates,
 * brokerage not billed yet, and TDS certificates awaited. No buyer names, phones or notes.
 * Needs export.run and invoice.read; watermarked, rate-limited and audited.
 */
export const GET = defineRoute({
  name: "collections.export",
  method: "GET",
  auth: "tenant",
  permission: "export.run",
  input: z.object({}),
  probe: () => ({}),
  rateLimit: { limit: 20, windowSeconds: 3600 },
  handler: async ({ ctx, tx, actor }) => {
    if (!canExport(ctx, "collections")) throw new ForbiddenError();
    const v = await collectionsView(tx, ctx);
    const t = serverT();
    const k = (key: string, values?: Record<string, string | number>) =>
      t(`collections.exportCsv.${key}`, values);
    const marks = watermark(ctx, {
      title: k("title"),
      by: (x) => t("reports.export.by", x),
      confidential: t("reports.export.confidential"),
    });
    const d = (v: string | null) => (v ? formatDate(v) : "");
    const lines = [
      ...marks,
      "",
      csvRow([k("open")]),
      csvRow([
        k("col.invoice"),
        k("col.billedTo"),
        k("col.date"),
        k("col.due"),
        k("col.total"),
        k("col.balance"),
        k("col.days"),
        k("col.ageing"),
        k("col.promised"),
        k("col.next"),
      ]),
      ...v.invoices.map((r) =>
        csvRow([
          r.number ?? "",
          r.billedName,
          d(r.invoiceDate),
          d(r.dueDate),
          formatINRFull(r.totalPaise),
          formatINRFull(r.balancePaise),
          r.daysPastDue,
          t(`collections.ageing.${r.bucket}`),
          d(r.followup?.promisedOn ?? null),
          d(r.followup?.nextOn ?? null),
        ]),
      ),
      csvRow([k("total"), "", "", "", "", formatINRFull(v.outstandingPaise)]),
      "",
      csvRow([k("unbilled")]),
      csvRow([
        k("col.bookedOn"),
        k("col.unit"),
        k("col.developer"),
        k("col.earned"),
        k("col.toBill"),
      ]),
      ...v.unbilled.bookings.map((b) =>
        csvRow([
          d(b.bookedOn),
          b.unit,
          b.developerName ?? "",
          formatINRFull(b.earnedPaise),
          formatINRFull(b.leftPaise),
        ]),
      ),
      ...v.unbilled.leases.map((l) =>
        csvRow([
          d(l.startOn),
          l.unit,
          t(`collections.leaseSide.${l.side}`),
          "",
          formatINRFull(l.leftPaise),
        ]),
      ),
      "",
      csvRow([k("tds", { fy: v.tds.fy })]),
      csvRow([k("col.received"), k("col.invoice"), k("col.billedTo"), k("col.tdsAmount")]),
      ...v.tds.awaiting.map((a) =>
        csvRow([d(a.receivedOn), a.number ?? "", a.billedName, formatINRFull(a.tdsPaise)]),
      ),
      "",
      marks[1]!,
    ];
    await record(tx, actor, {
      action: "export.run",
      entityType: "collections",
      entityId: null,
      after: {
        invoices: v.invoices.length,
        unbilled: v.unbilled.bookings.length + v.unbilled.leases.length,
        tdsAwaiting: v.tds.awaiting.length,
      },
    });
    return csvResponse(toCsv(lines), `collections-${istStamp()}.csv`);
  },
});
