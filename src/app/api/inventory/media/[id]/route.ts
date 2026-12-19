import { eq } from "drizzle-orm";
import { z } from "zod";
import { record } from "@/server/audit";
import { projectMedia } from "@/server/db/schema";
import { NotFoundError } from "@/server/ops/errors";
import { defineRoute } from "@/server/ops/route";
import { grantRead, storageEnabled } from "@/server/storage";

export const dynamic = "force-dynamic";

/**
 * Open a project photo, brochure or floor plan: permission check, audit event, then a 60-second
 * presigned URL (S3) or the bytes (disk storage in dev/test).
 */
export const GET = defineRoute({
  name: "projectMedia.open",
  method: "GET",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ id: z.uuid(), download: z.enum(["1"]).optional() }),
  probe: (b) => ({ id: b.mediaId }),
  rateLimit: { limit: 300, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const [m] = await tx.select().from(projectMedia).where(eq(projectMedia.id, input.id)).limit(1);
    if (!m || !storageEnabled()) throw new NotFoundError();
    const download = input.download === "1";
    await record(tx, actor, {
      action: download ? "project.media.download" : "project.media.view",
      entityType: "project",
      entityId: m.projectId,
      after: { mediaId: m.id, kind: m.kind },
    });
    const grant = await grantRead(ctx.tenantId, m.storageKey, {
      contentType: m.contentType,
      download,
    });
    const headers = {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };
    if (grant.kind === "redirect")
      return new Response(null, { status: 302, headers: { ...headers, Location: grant.url } });
    return new Response(Buffer.from(grant.body), {
      status: 200,
      headers: {
        ...headers,
        "Content-Type": grant.contentType,
        "Content-Disposition": download ? "attachment" : "inline",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  },
});
