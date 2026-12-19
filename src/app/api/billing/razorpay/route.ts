import { createHash } from "node:crypto";
import { z } from "zod";
import { applyRazorpayEvent } from "@/server/billing";
import { razorpayWebhook, verifyRazorpaySignature } from "@/server/billing/provider";
import { env } from "@/server/env";
import { defineRoute } from "@/server/ops/route";

export const dynamic = "force-dynamic";

/**
 * Razorpay subscription webhook. Proof is the HMAC signature over the raw body with our webhook
 * secret. The firm is the `notes.tenant_id` our server wrote into the signed body, then checked
 * against the provider subscription id we stored for that firm. A retried delivery (same event id)
 * is acknowledged and ignored.
 */
export const POST = defineRoute({
  name: "billing.razorpayWebhook",
  method: "POST",
  input: z.object({}),
  auth: "public",
  rateLimit: { limit: 600, windowSeconds: 60 },
  skipOriginCheck: true,
  rawBody: true,
  probe: null,
  probeExemptReason:
    "Payment provider webhook. Verified by HMAC over the raw body; the firm is the server-written tenant id inside the signed body, and must match the provider subscription id stored in that firm's own row. Covered by test/db/billing.test.ts.",
  handler: async ({ req }) => {
    if (env().BILLING_PROVIDER !== "razorpay")
      return Response.json({ error: "not_found" }, { status: 404 });
    const raw = (await req.text()).slice(0, 100_000);
    if (!verifyRazorpaySignature(raw, req.headers.get("x-razorpay-signature")))
      return Response.json({ error: "bad_signature" }, { status: 401 });
    let parsed: z.infer<typeof razorpayWebhook>;
    try {
      parsed = razorpayWebhook.parse(JSON.parse(raw));
    } catch {
      return Response.json({ error: "invalid" }, { status: 400 });
    }
    const header = req.headers.get("x-razorpay-event-id")?.slice(0, 100);
    const eventId = `razorpay:${header || createHash("sha256").update(raw).digest("hex")}`;
    const r = await applyRazorpayEvent(parsed, eventId);
    return Response.json({ ok: true, applied: r.applied });
  },
});
