import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { statementForBuyer } from "@/server/domain/buyer-portal";
import { readBuyerCookie } from "@/server/http/buyer-cookie";
import { defineRoute } from "@/server/ops/route";
import { renderStatementPdf } from "@/server/pdf/statement";
import { formatDateTime, istDateKey } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * The buyer's own payment statement as a PDF. The firm comes only from the link token and the
 * buyer's session cookie must be for that link. Audited.
 */
export const GET = defineRoute({
  name: "buyerPortal.statement",
  method: "GET",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120) }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: null,
  probeExemptReason:
    "Public buyer page statement. The firm comes only from the server-verified link token and a session made for that link is required; covered by test/db/payment-reminders.test.ts.",
  handler: async ({ input, meta }) => {
    const d = await statementForBuyer(input.token, await readBuyerCookie(), meta);
    if (!d) return new Response("Not found", { status: 404 });
    const t = await getTranslations("buyer.statement");
    const now = new Date();
    const bytes = await renderStatementPdf(
      { ...d, today: istDateKey(now), by: d.view.buyerName, at: formatDateTime(now) },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="payment-statement.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  },
});
