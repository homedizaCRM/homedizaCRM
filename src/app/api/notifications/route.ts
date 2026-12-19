import { z } from "zod";
import { defineRoute } from "@/server/ops/route";
import { notificationsFor } from "@/server/queries/inbound";

export const dynamic = "force-dynamic";

/** Polled by the bell in the top bar. Your own notifications only. */
export const GET = defineRoute({
  name: "notifications.poll",
  method: "GET",
  auth: "tenant",
  permission: "app.access",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) =>
    Response.json(await notificationsFor(tx, ctx), { headers: { "Cache-Control": "no-store" } }),
});
