import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { withTenant } from "@/server/db/client";
import { openQuote, quoteTokenTenant } from "@/server/domain/quotes";
import { defineRoute } from "@/server/ops/route";
import { renderQuotePdf } from "@/server/pdf/quote";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * The buyer's cost sheet as a PDF, from their quote link. The firm comes only from the link token;
 * the link must still work. Audited.
 */
export const GET = defineRoute({
  name: "quotes.publicPdf",
  method: "GET",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120) }),
  rateLimit: { limit: 20, windowSeconds: 600 },
  probe: null,
  probeExemptReason:
    "Public quote PDF. The firm comes only from the server-verified link token and the link must be live; covered by test/db/quotes.test.ts.",
  handler: async ({ input, meta }) => {
    const d = await openQuote(input.token, new Date(), false);
    const tenantId = quoteTokenTenant(input.token);
    if (d.state !== "open" || !tenantId) return new Response("Not found", { status: 404 });
    await withTenant({ tenantId }, (tx) =>
      record(
        tx,
        { tenantId, userId: null, kind: "system", ...meta },
        {
          action: "quote.pdf",
          entityType: "quote",
          entityId: d.quote.id,
          after: { number: d.quote.number, by: "buyer" },
        },
      ),
    );
    const t = await getTranslations("quotes");
    const bytes = await renderQuotePdf(
      {
        quote: d.quote,
        buyerName: d.buyerFirstName,
        agentName: d.agentName,
        firm: d.firm,
        by: d.buyerFirstName,
        at: formatDateTime(new Date()),
      },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="cost-sheet-${d.quote.number.replace(/\//g, "-")}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  },
});
