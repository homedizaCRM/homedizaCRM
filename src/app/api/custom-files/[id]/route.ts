import { z } from "zod";
import { record } from "@/server/audit";
import { getVisibleCustomFile } from "@/server/domain/custom-fields";
import { fileResponse } from "@/server/http/file-response";
import { NotFoundError } from "@/server/ops/errors";
import { defineRoute } from "@/server/ops/route";
import { storageEnabled } from "@/server/storage";

export const dynamic = "force-dynamic";

/**
 * Open the file in a custom field. The record must be in this user's scope with read access to
 * its custom fields (checked inside); the view is audited and served through a 60-second
 * presigned URL.
 */
export const GET = defineRoute({
  name: "customFields.openFile",
  method: "GET",
  auth: "tenant",
  permission: "app.access",
  input: z.object({ id: z.uuid(), download: z.enum(["1"]).optional() }),
  probe: (b) => ({ id: b.customFileId }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    if (!storageEnabled()) throw new NotFoundError();
    const { attachment, entity } = await getVisibleCustomFile(tx, ctx, input.id);
    const download = input.download === "1";
    await record(tx, actor, {
      action: download ? "custom_file.download" : "custom_file.view",
      entityType: entity,
      entityId: attachment.entityId,
      after: { field: attachment.fieldKey, attachmentId: attachment.id },
    });
    return fileResponse(ctx.tenantId, attachment, download);
  },
});
