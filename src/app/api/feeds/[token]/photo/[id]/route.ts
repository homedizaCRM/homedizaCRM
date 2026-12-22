import { z } from "zod";
import { record } from "@/server/audit";
import { withTenant } from "@/server/db/client";
import { feedPhoto } from "@/server/domain/portal-listings";
import { fileResponse } from "@/server/http/file-response";
import { defineRoute } from "@/server/ops/route";
import { storageEnabled } from "@/server/storage";

export const dynamic = "force-dynamic";

/**
 * A photo in a portal feed. The tenant comes only from the feed token; the photo must belong to a
 * listing the live feed carries now. Audited, then a 60-second grant.
 */
export const GET = defineRoute({
  name: "feeds.photo",
  method: "GET",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120), id: z.uuid() }),
  rateLimit: { limit: 600, windowSeconds: 60 },
  probe: null,
  probeExemptReason:
    "Public portal feed photo. The tenant comes only from the server-verified feed token and the photo must belong to a live listing in that feed; covered by test/db/portal-listings.test.ts.",
  handler: async ({ input, meta }) => {
    if (!storageEnabled()) return new Response("Not found", { status: 404 });
    const p = await feedPhoto(input.token, input.id);
    if (!p) return new Response("Not found", { status: 404 });
    await withTenant({ tenantId: p.tenantId }, (tx) =>
      record(
        tx,
        { tenantId: p.tenantId, userId: null, kind: "system", ...meta },
        {
          action: "listing_feed.photo",
          entityType: "listing_feed",
          entityId: p.feedId,
          after: { photoId: p.id },
        },
      ),
    );
    return fileResponse(p.tenantId, p, false);
  },
});
