import { z } from "zod";
import { record } from "@/server/audit";
import { billAttachment } from "@/server/domain/finance";
import { NotFoundError } from "@/server/ops/errors";
import { defineRoute } from "@/server/ops/route";
import { canSeeExpenses, ForbiddenError } from "@/server/policy";
import { storageEnabled } from "@/server/storage";
import { fileResponse } from "@/server/http/file-response";

export const dynamic = "force-dynamic";

/** M47: an expense's bill, for whoever records expenses or sees profit. Audited, 60-second grant. */
export const GET = defineRoute({
  name: "expense.bill.open",
  method: "GET",
  auth: "tenant",
  permission: "app.access",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.expenseBillId }),
  rateLimit: { limit: 240, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    if (!canSeeExpenses(ctx)) throw new ForbiddenError("expense.manage");
    const a = await billAttachment(tx, input.id);
    if (!a || !storageEnabled()) throw new NotFoundError();
    await record(tx, actor, {
      action: "attachment.view",
      entityType: "expense",
      entityId: a.entityId,
      after: { attachmentId: a.id },
    });
    return fileResponse(ctx.tenantId, a, false);
  },
});
