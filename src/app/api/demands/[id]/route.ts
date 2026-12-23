import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { firmForPdf } from "@/server/domain/buyer-portal";
import { demandForPdf } from "@/server/domain/construction";
import { defineRoute } from "@/server/ops/route";
import { renderDemandPdf } from "@/server/pdf/demand";
import { formatDateTime, istDateKey } from "@/lib/format";

export const dynamic = "force-dynamic";

/** M45: a demand letter for an installment its construction stage made due. Audited. */
export const GET = defineRoute({
  name: "construction.demand.pdf",
  method: "GET",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.bookingPaymentId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const d = await demandForPdf(tx, ctx, input.id);
    await record(tx, actor, {
      action: "construction.demand.pdf",
      entityType: "booking",
      entityId: d.bookingId,
      after: { paymentId: input.id, dueOn: d.dueOn },
    });
    const t = await getTranslations("construction.pdf");
    const now = new Date();
    const bytes = await renderDemandPdf(
      {
        ...d,
        unit: [d.unitNumber ? t("unit", { unit: d.unitNumber }) : null, d.towerName, d.projectName]
          .filter(Boolean)
          .join(" · "),
        firm: await firmForPdf(tx),
        issuedOn: istDateKey(now),
        by: ctx.userName,
        at: formatDateTime(now),
      },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="demand-${d.dueOn}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
