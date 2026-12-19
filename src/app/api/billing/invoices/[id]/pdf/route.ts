import { z } from "zod";
import { record } from "@/server/audit";
import { getInvoice } from "@/server/billing/store";
import { env } from "@/server/env";
import { serverT } from "@/server/i18n";
import { NotFoundError } from "@/server/ops/errors";
import { defineRoute } from "@/server/ops/route";
import { renderInvoicePdf } from "@/server/pdf/invoice";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

/** Homediza's invoice to this firm, as a PDF. Another firm's invoice id reads as not found. */
export const GET = defineRoute({
  name: "billing.invoicePdf",
  method: "GET",
  auth: "tenant",
  permission: "billing.manage",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.billingInvoiceId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, tx, actor }) => {
    const inv = await getInvoice(tx, input.id);
    if (!inv) throw new NotFoundError();
    await record(tx, actor, {
      action: "billing.invoice_pdf",
      entityType: "billing_invoice",
      entityId: inv.id,
      after: { number: inv.number },
    });
    const e = env();
    const t = serverT();
    const tp = (k: string, v?: Record<string, string | number>) => t(`bookings.pdf.${k}`, v);
    const tb = (k: string, v?: Record<string, string | number>) => t(`billing.${k}`, v);
    const description = tb("pdf.line", {
      seats: inv.seats,
      from: formatDate(inv.periodStart),
      to: formatDate(inv.periodEnd),
    });
    const bytes = await renderInvoicePdf(
      {
        invoice: {
          number: inv.number,
          status: "issued",
          invoiceDate: inv.invoiceDate,
          dueDate: null,
          billedName: inv.billedName,
          billedGstin: inv.billedGstin,
          billedStateCode: inv.billedStateCode,
          billedAddress: inv.billedAddress,
          supplierGstin: inv.supplierGstin,
          supplierStateCode: inv.supplierStateCode,
          placeOfSupply: inv.placeOfSupply,
          sac: e.PLATFORM_SAC,
          gstBps: inv.gstBps,
          taxablePaise: inv.taxablePaise,
          cgstPaise: inv.cgstPaise,
          sgstPaise: inv.sgstPaise,
          igstPaise: inv.igstPaise,
          totalPaise: inv.totalPaise,
          notes: inv.status === "paid" ? tb("pdf.paid") : null,
        },
        lines: [{ description, amountPaise: inv.taxablePaise }],
        firm: {
          name: e.PLATFORM_LEGAL_NAME,
          legalName: e.PLATFORM_LEGAL_NAME,
          address: e.PLATFORM_ADDRESS ?? null,
          city: null,
          rera: null,
        },
      },
      // Same layout as brokerage invoices; only the footer differs.
      (k, v) => (k === "footer" ? tb("pdf.footer", { sac: e.PLATFORM_SAC }) : tp(k, v)),
    );
    const name = inv.number.replace(/[^A-Za-z0-9-]+/g, "-");
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="homediza-${name}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
