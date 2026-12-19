import { z } from "zod";
import { record } from "@/server/audit";
import { withTenant } from "@/server/db/client";
import { sharePhoto } from "@/server/domain/matching";
import { defineRoute } from "@/server/ops/route";
import { grantRead, storageEnabled } from "@/server/storage";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404 });

/**
 * A project photo on a public share page. The tenant comes only from the share token; the photo must
 * belong to a project the link shows, and the link must be live. Audited, then a 60-second grant.
 */
export const GET = defineRoute({
  name: "shares.photo",
  method: "GET",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120), id: z.uuid() }),
  rateLimit: { limit: 240, windowSeconds: 60 },
  probe: null,
  probeExemptReason:
    "Public share page photo. The tenant comes only from the server-verified share token and the photo must belong to a unit on that live link; covered by test/db/matching.test.ts.",
  handler: async ({ input, meta }) => {
    if (!storageEnabled()) return notFound();
    const m = await sharePhoto(input.token, input.id);
    if (!m) return notFound();
    await withTenant({ tenantId: m.tenantId }, (tx) =>
      record(
        tx,
        { tenantId: m.tenantId, userId: null, kind: "system", ...meta },
        {
          action: "share.photo.view",
          entityType: "share_link",
          entityId: m.shareId,
          after: { mediaId: m.id },
        },
      ),
    );
    const grant = await grantRead(m.tenantId, m.storageKey, {
      contentType: m.contentType,
      download: false,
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
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  },
});
