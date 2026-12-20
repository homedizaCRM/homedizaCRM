import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { statementForStaff } from "@/server/domain/buyer-portal";
import { defineRoute } from "@/server/ops/route";
import { renderStatementPdf } from "@/server/pdf/statement";
import { formatDateTime, istDateKey } from "@/lib/format";

export const dynamic = "force-dynamic";

/** A buyer's payment statement as a PDF, for staff who can see the booking. Audited. */
export const GET = defineRoute({
  name: "bookings.statement",
  method: "GET",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.bookingId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const d = await statementForStaff(tx, ctx, input.id);
    await record(tx, actor, {
      action: "booking.statement",
      entityType: "booking",
      entityId: input.id,
      after: { payments: d.view.payments.length },
    });
    const t = await getTranslations("buyer.statement");
    const now = new Date();
    const bytes = await renderStatementPdf(
      { ...d, today: istDateKey(now), by: ctx.userName, at: formatDateTime(now) },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="payment-statement.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
