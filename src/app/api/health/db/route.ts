import { z } from "zod";
import { measureRoundTrips } from "@/server/db/client";
import { defineRoute } from "@/server/ops/route";

/**
 * Database round-trip time from this server, for spotting a server and database in different
 * regions (every page makes many round trips, so distance multiplies). Reads no table and returns
 * only timings. Rate-limited per IP.
 */
export const GET = defineRoute({
  name: "health.db",
  method: "GET",
  auth: "public",
  input: z.object({}),
  rateLimit: { limit: 20, windowSeconds: 60 },
  probe: () => ({}),
  handler: async () => {
    const times = await measureRoundTrips();
    const sorted = [...times].sort((a, b) => a - b);
    return Response.json(
      { ok: true, roundTripMs: times, medianMs: sorted[2] },
      { headers: { "cache-control": "no-store" } },
    );
  },
});
