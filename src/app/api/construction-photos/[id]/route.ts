import { z } from "zod";
import { record } from "@/server/audit";
import { photoAttachment } from "@/server/domain/construction";
import { NotFoundError } from "@/server/ops/errors";
import { defineRoute } from "@/server/ops/route";
import { storageEnabled } from "@/server/storage";
import { fileResponse } from "@/server/http/file-response";

export const dynamic = "force-dynamic";

/** M45: a construction site photo, for staff who can see inventory. Audited, 60-second grant. */
export const GET = defineRoute({
  name: "construction.photo.open",
  method: "GET",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.constructionPhotoId }),
  rateLimit: { limit: 240, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const a = await photoAttachment(tx, input.id);
    if (!a || !storageEnabled()) throw new NotFoundError();
    await record(tx, actor, {
      action: "attachment.view",
      entityType: "construction_update",
      entityId: a.entityId,
      after: { attachmentId: a.id },
    });
    return fileResponse(ctx.tenantId, a, false);
  },
});
