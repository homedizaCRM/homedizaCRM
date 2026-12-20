import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { record } from "@/server/audit";
import { defineRoute } from "@/server/ops/route";
import { renderLeasePdf } from "@/server/pdf/lease";
import { leaseForPdf } from "@/server/queries/leases";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * A lease summary as a PDF, for people who can see the owner (owner.read). The tenant's name is
 * printed only when their lead is in the user's scope. Every download is audited.
 */
export const GET = defineRoute({
  name: "leases.pdf",
  method: "GET",
  auth: "tenant",
  permission: "owner.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.leaseId }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const d = await leaseForPdf(tx, ctx, input.id);
    await record(tx, actor, {
      action: "lease.pdf",
      entityType: "lease",
      entityId: input.id,
      after: { status: d.lease.status },
    });
    const t = await getTranslations("leases.pdf");
    const bytes = await renderLeasePdf(
      { ...d, by: ctx.userName, at: formatDateTime(new Date()) },
      (k, v) => t(k, v),
    );
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="lease-summary.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
