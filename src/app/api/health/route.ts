import { z } from "zod";
import { defineRoute } from "@/server/ops/route";

export const GET = defineRoute({
  name: "health",
  method: "GET",
  auth: "public",
  input: z.object({}),
  probe: () => ({}),
  handler: async () => Response.json({ ok: true }, { headers: { "cache-control": "no-store" } }),
});
