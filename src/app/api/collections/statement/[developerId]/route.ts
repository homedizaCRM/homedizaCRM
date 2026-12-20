import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { partyStatement } from "@/server/domain/collections";
import { defineRoute } from "@/server/ops/route";
import { renderAccountStatementPdf } from "@/server/pdf/account-statement";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

/** A developer's statement of account (brokerage invoices, payments, balance) as a PDF. Audited. */
export const GET = defineRoute({
  name: "collections.statement",
  method: "GET",
  auth: "tenant",
  permission: "invoice.read",
  input: z.object({ developerId: z.uuid() }),
  probe: (b) => ({ developerId: b.developerId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const now = new Date();
    const d = await partyStatement(tx, input.developerId, now);
    await record(tx, actor, {
      action: "collections.statement",
      entityType: "developer",
      entityId: d.party.id,
      after: { invoices: d.lines.length, balancePaise: d.balancePaise.toString() },
    });
    const t = await getTranslations("collections.pdf");
    const bytes = await renderAccountStatementPdf(
      { ...d, by: ctx.userName, at: formatDateTime(now) },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="statement-of-account.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
