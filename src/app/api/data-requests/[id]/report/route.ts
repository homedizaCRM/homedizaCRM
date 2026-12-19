import { z } from "zod";
import { record } from "@/server/audit";
import { accessReport } from "@/server/domain/data-requests";
import { istStamp } from "@/server/domain/export-response";
import { defineRoute } from "@/server/ops/route";

export const dynamic = "force-dynamic";

/**
 * The data report for an access request: everything the firm holds about the person, as JSON, to
 * send to them. Needs privacy.manage; rate-limited and audited (no personal data in the audit).
 */
export const GET = defineRoute({
  name: "dataRequests.report",
  method: "GET",
  auth: "tenant",
  permission: "privacy.manage",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.dataRequestId }),
  rateLimit: { limit: 20, windowSeconds: 3600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const data = await accessReport(tx, ctx, input.id);
    await record(tx, actor, {
      action: "data_request.report",
      entityType: "data_request",
      entityId: input.id,
      after: { enquiries: data.enquiries.length, consents: data.consents.length },
    });
    return new Response(JSON.stringify({ firm: ctx.tenant.name, ...data }, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="data-report-${istStamp()}.json"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
