import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { quotePdfForStaff } from "@/server/domain/quotes";
import { env } from "@/server/env";
import { defineRoute } from "@/server/ops/route";
import { renderQuotePdf } from "@/server/pdf/quote";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

/** A quote's cost sheet as a PDF, for staff who can see the lead. Audited. */
export const GET = defineRoute({
  name: "quotes.pdf",
  method: "GET",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.quoteId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const d = await quotePdfForStaff(tx, ctx, input.id, env().APP_URL);
    await record(tx, actor, {
      action: "quote.pdf",
      entityType: "quote",
      entityId: input.id,
      after: { number: d.quote.number },
    });
    const t = await getTranslations("quotes");
    const bytes = await renderQuotePdf(
      { ...d, by: ctx.userName, at: formatDateTime(new Date()) },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="cost-sheet.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
