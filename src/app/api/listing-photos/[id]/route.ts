import { eq } from "drizzle-orm";
import { z } from "zod";
import { record } from "@/server/audit";
import { listingPhotos } from "@/server/db/schema";
import { fileResponse } from "@/server/http/file-response";
import { NotFoundError } from "@/server/ops/errors";
import { defineRoute } from "@/server/ops/route";
import { storageEnabled } from "@/server/storage";

export const dynamic = "force-dynamic";

/** A listing photo for staff: permission check, audit, then a 60-second grant. */
export const GET = defineRoute({
  name: "listingPhotos.open",
  method: "GET",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.listingPhotoId }),
  rateLimit: { limit: 300, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const [p] = await tx
      .select()
      .from(listingPhotos)
      .where(eq(listingPhotos.id, input.id))
      .limit(1);
    if (!p || !storageEnabled()) throw new NotFoundError();
    await record(tx, actor, {
      action: "portal_listing.photo.view",
      entityType: "unit",
      entityId: p.unitId,
      after: { photoId: p.id },
    });
    return fileResponse(ctx.tenantId, p, false);
  },
});
