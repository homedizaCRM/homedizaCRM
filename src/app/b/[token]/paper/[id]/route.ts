import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { paperForBuyer } from "@/server/domain/booking-papers";
import { readBuyerCookie } from "@/server/http/buyer-cookie";
import { defineRoute } from "@/server/ops/route";
import { renderPaperPdf } from "@/server/pdf/booking-paper";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * A booking paper on the buyer's page, as a PDF. The firm comes only from the link token, the
 * buyer's session cookie must be for that link, and the paper must be one sent on its booking.
 * Audited.
 */
export const GET = defineRoute({
  name: "buyerPortal.paper",
  method: "GET",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120), id: z.uuid() }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: null,
  probeExemptReason:
    "Public buyer page paper. The firm comes only from the server-verified link token, a session made for that link is required and only that booking's sent papers answer; covered by test/db/booking-papers.test.ts.",
  handler: async ({ input, meta }) => {
    const d = await paperForBuyer(input.token, await readBuyerCookie(), input.id, meta);
    if (!d) return new Response("Not found", { status: 404 });
    const t = await getTranslations("papers");
    const bytes = await renderPaperPdf(
      {
        paper: d.paper,
        firm: d.firm,
        by: d.paper.snapshot.values["buyer.name"],
        at: formatDateTime(new Date()),
      },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${d.paper.kind.replace("_", "-")}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  },
});
