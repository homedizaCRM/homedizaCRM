import { z } from "zod";
import { record } from "@/server/audit";
import { getVisibleReceipt } from "@/server/domain/bookings";
import { fileResponse } from "@/server/http/file-response";
import { NotFoundError } from "@/server/ops/errors";
import { defineRoute } from "@/server/ops/route";
import { storageEnabled } from "@/server/storage";

export const dynamic = "force-dynamic";

/**
 * Open a buyer payment receipt. The booking must be visible to this user; the view is audited and
 * served through a 60-second presigned URL.
 */
export const GET = defineRoute({
  name: "bookings.receipts.open",
  method: "GET",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ id: z.uuid(), download: z.enum(["1"]).optional() }),
  probe: (b) => ({ id: b.receiptId }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    if (!storageEnabled()) throw new NotFoundError();
    const { attachment, booking } = await getVisibleReceipt(tx, ctx, input.id);
    const download = input.download === "1";
    await record(tx, actor, {
      action: download ? "booking.receipt.download" : "booking.receipt.view",
      entityType: "booking",
      entityId: booking.id,
      after: { paymentId: attachment.entityId, attachmentId: attachment.id },
    });
    return fileResponse(ctx.tenantId, attachment, download);
  },
});
