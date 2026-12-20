import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { defineRoute } from "@/server/ops/route";
import { renderAvailabilityPdf } from "@/server/pdf/availability";
import { towerChart } from "@/server/queries/inventory";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * A tower's availability chart as a PDF (M13): flats by floor with status and price. It holds no
 * personal data; the footer names who downloaded it and when, and every download is audited.
 */
export const GET = defineRoute({
  name: "towers.availabilityPdf",
  method: "GET",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.towerId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const d = await towerChart(tx, input.id);
    await record(tx, actor, {
      action: "tower.availability_pdf",
      entityType: "tower",
      entityId: d.tower.id,
      after: { units: d.units.length },
    });
    const t = await getTranslations("inventory.map.pdf");
    const bytes = await renderAvailabilityPdf(
      { ...d, by: ctx.userName, at: formatDateTime(new Date()) },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="availability.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
