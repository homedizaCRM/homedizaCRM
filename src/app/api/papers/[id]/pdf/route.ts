import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { paperForStaff } from "@/server/domain/booking-papers";
import { defineRoute } from "@/server/ops/route";
import { renderPaperPdf } from "@/server/pdf/booking-paper";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

/** A booking paper as a PDF, for staff who can see the booking. Audited. */
export const GET = defineRoute({
  name: "papers.pdf",
  method: "GET",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.paperId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const d = await paperForStaff(tx, ctx, input.id);
    await record(tx, actor, {
      action: "booking_paper.pdf",
      entityType: "booking",
      entityId: d.paper.bookingId,
      after: { paperId: d.paper.id, number: d.paper.number },
    });
    const t = await getTranslations("papers");
    const bytes = await renderPaperPdf(
      { paper: d.paper, firm: d.firm, by: ctx.userName, at: formatDateTime(new Date()) },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${d.paper.kind.replace("_", "-")}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
