import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { record } from "@/server/audit";
import { attachments } from "@/server/db/schema";
import { getVisibleLead } from "@/server/domain/leads";
import { NotFoundError } from "@/server/ops/errors";
import { defineRoute } from "@/server/ops/route";
import { grantRead, storageEnabled } from "@/server/storage";

export const dynamic = "force-dynamic";

/**
 * Open a document or voice note. Policy check (the lead must be visible to this user), audit
 * event, then a 60-second presigned URL (S3) or the bytes (disk storage in dev/test).
 */
export const GET = defineRoute({
  name: "files.open",
  method: "GET",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ id: z.uuid(), download: z.enum(["1"]).optional() }),
  probe: (b) => ({ id: b.attachmentId }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: async ({ input, ctx, tx, actor }) => {
    const a = (
      await tx
        .select()
        .from(attachments)
        .where(and(eq(attachments.id, input.id), isNull(attachments.deletedAt)))
        .limit(1)
    )[0];
    if (!a || a.entityType !== "lead" || !storageEnabled()) throw new NotFoundError();
    await getVisibleLead(tx, ctx, a.entityId);
    const download = input.download === "1";
    await record(tx, actor, {
      action: download ? "attachment.download" : "attachment.view",
      entityType: "lead",
      entityId: a.entityId,
      after: { attachmentId: a.id, kind: a.kind },
    });
    const grant = await grantRead(ctx.tenantId, a.storageKey, {
      contentType: a.contentType,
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
