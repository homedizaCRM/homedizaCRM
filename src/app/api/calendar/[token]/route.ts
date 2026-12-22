import { z } from "zod";
import { openCalendar } from "@/server/domain/calendar";
import { env } from "@/server/env";
import { defineRoute } from "@/server/ops/route";

export const dynamic = "force-dynamic";

/**
 * A member's private calendar link (M33), read by calendar apps. The firm comes only from the
 * server-verified token. Visits and follow-ups only; no phone numbers or addresses.
 */
export const GET = defineRoute({
  name: "calendar.get",
  method: "GET",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120) }),
  rateLimit: { limit: 30, windowSeconds: 60 },
  probe: null,
  probeExemptReason:
    "Public calendar link. The tenant comes only from the server-verified calendar token (blind-index lookup inside that tenant under RLS) and the events are the link owner's own, in their own scope; covered by test/db/calendar.test.ts.",
  handler: async ({ input, meta }) => {
    const ics = await openCalendar(input.token, env().APP_URL, meta);
    if (!ics) return new Response("Not found", { status: 404 });
    return new Response(ics, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="homediza.ics"',
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
      },
    });
  },
});
