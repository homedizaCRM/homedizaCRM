import { z } from "zod";
import { openFeed } from "@/server/domain/portal-listings";
import { env } from "@/server/env";
import { feedJson, feedXml } from "@/server/feeds/render";
import { defineRoute } from "@/server/ops/route";

export const dynamic = "force-dynamic";

/**
 * A portal listing feed (M30). The firm comes only from the server-verified feed token. XML by
 * default, JSON with ?format=json. No owner details are ever in it.
 */
export const GET = defineRoute({
  name: "feeds.get",
  method: "GET",
  auth: "public",
  input: z.object({
    token: z.string().min(40).max(120),
    format: z.enum(["xml", "json"]).optional(),
  }),
  rateLimit: { limit: 60, windowSeconds: 60 },
  probe: null,
  probeExemptReason:
    "Public portal feed. The tenant comes only from the server-verified feed token (blind-index lookup inside that tenant under RLS); covered by test/db/portal-listings.test.ts.",
  handler: async ({ input, meta }) => {
    const d = await openFeed(input.token, env().APP_URL, meta);
    if (!d) return new Response("Not found", { status: 404 });
    const headers = {
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    };
    if (input.format === "json") return Response.json(feedJson(d), { headers });
    return new Response(feedXml(d), {
      headers: { ...headers, "Content-Type": "application/xml; charset=utf-8" },
    });
  },
});
