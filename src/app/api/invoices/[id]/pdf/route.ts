import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { defineRoute } from "@/server/ops/route";
import { renderInvoicePdf } from "@/server/pdf/invoice";
import { loadInvoice } from "@/server/queries/bookings";

export const dynamic = "force-dynamic";

/**
 * The invoice as a PDF. Invoice staff, or anyone who can see the booking, may open it; drafts and
 * cancelled invoices carry a large watermark. Every download is audited.
 */
export const GET = defineRoute({
  name: "invoices.pdf",
  method: "GET",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.invoiceId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const d = await loadInvoice(tx, ctx, input.id);
    await record(tx, actor, {
      action: "invoice.pdf",
      entityType: "invoice",
      entityId: d.invoice.id,
      after: { number: d.invoice.number, status: d.invoice.status },
    });
    const t = await getTranslations("bookings.pdf");
    const bytes = await renderInvoicePdf(d, (k, v) => t(k, v));
    const name = (d.invoice.number ?? "draft").replace(/[^A-Za-z0-9-]+/g, "-");
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="invoice-${name}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
