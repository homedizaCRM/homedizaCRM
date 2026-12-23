import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { firmForPdf } from "@/server/domain/buyer-portal";
import { eoiForReceipt } from "@/server/domain/eoi";
import { defineRoute } from "@/server/ops/route";
import { renderEoiPdf } from "@/server/pdf/eoi";
import { formatBhk, formatDateTime, formatINR } from "@/lib/format";

export const dynamic = "force-dynamic";

/** M43: an EOI acknowledgement for the buyer, for staff who can see the EOI. Audited. */
export const GET = defineRoute({
  name: "eoi.pdf",
  method: "GET",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.eoiId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const { eoi: e, launchOn } = await eoiForReceipt(tx, ctx, input.id);
    await record(tx, actor, {
      action: "eoi.pdf",
      entityType: "eoi",
      entityId: e.id,
      after: { queueNo: e.queueNo },
    });
    const t = await getTranslations("eoi.pdf");
    const te = await getTranslations("eoi");
    const tm = await getTranslations("bookings.modes");
    const wishes = [
      e.bhk.length ? formatBhk(e.bhk) : null,
      e.towerName,
      e.floorBand !== "any" ? te(`floorBands.${e.floorBand}`) : null,
      e.budgetMaxPaise !== null ? te("upTo", { amount: formatINR(e.budgetMaxPaise) }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const bytes = await renderEoiPdf(
      {
        eoi: {
          label: e.label,
          projectName: e.projectName,
          buyerName: e.buyerName,
          tokenPaise: e.tokenPaise,
          paidOn: e.paidOn,
          mode: tm(e.mode),
          reference: e.reference,
          wishes: wishes || te("anyFlat"),
          status: te(`status.${e.status}`),
        },
        launchOn,
        firm: await firmForPdf(tx),
        by: ctx.userName,
        at: formatDateTime(new Date()),
      },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="eoi-${e.queueNo}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
