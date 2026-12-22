import { createHmac } from "node:crypto";
import { z } from "zod";
import { applyWaStatuses, resolveHook } from "@/server/domain/followups";
import { safeEqual, tokenSecret, tokenTenant } from "@/server/domain/inbound";
import {
  parseInboundMessages,
  parseStatusWebhook,
  parseStopReplies,
} from "@/server/integrations/whatsapp";
import { receiveWaMessages } from "@/server/domain/wa-inbox";
import { applyWhatsappStops, STOP_WORDS } from "@/server/domain/campaigns";
import { defineRoute } from "@/server/ops/route";

export const dynamic = "force-dynamic";

const input = z.looseObject({ token: z.string().min(10).max(120) });
const EXEMPT =
  "WhatsApp delivery receipts, buyer messages (M29 inbox) and STOP replies. The tenant comes only from the server-verified hook token (blind-index match in that tenant's settings under RLS) and the body is checked against the firm's Meta app secret; covered by test/db/followups.test.ts.";
const LIMIT = { limit: 600, windowSeconds: 60 };
const MAX = 256 * 1024;

/** Meta's verify handshake: hub.verify_token must be the secret part of the hook token. */
export const GET = defineRoute({
  name: "hooks.whatsapp.verify",
  method: "GET",
  input,
  auth: "public",
  rateLimit: LIMIT,
  skipOriginCheck: true,
  rawBody: true,
  probe: null,
  probeExemptReason: EXEMPT,
  handler: async ({ input, req }) => {
    const hook = await resolveHook("wa", input.token, tokenTenant(input.token));
    const q = new URL(req.url).searchParams;
    const ok =
      hook &&
      q.get("hub.mode") === "subscribe" &&
      safeEqual(q.get("hub.verify_token") ?? "", tokenSecret(input.token));
    return ok
      ? new Response((q.get("hub.challenge") ?? "").slice(0, 200))
      : Response.json({ error: "forbidden" }, { status: 403 });
  },
});

export const POST = defineRoute({
  name: "hooks.whatsapp.status",
  method: "POST",
  input,
  auth: "public",
  rateLimit: LIMIT,
  skipOriginCheck: true,
  rawBody: true,
  probe: null,
  probeExemptReason: EXEMPT,
  handler: async ({ input, req }) => {
    const hook = await resolveHook("wa", input.token, tokenTenant(input.token));
    if (!hook) return Response.json({ error: "not_found" }, { status: 404 });
    const raw = await req.text();
    if (raw.length > MAX) return Response.json({ error: "too_large" }, { status: 413 });
    const sig = req.headers.get("x-hub-signature-256") ?? "";
    if (
      !hook.appSecret ||
      !sig.startsWith("sha256=") ||
      !safeEqual(sig.slice(7), createHmac("sha256", hook.appSecret).update(raw).digest("hex"))
    )
      return Response.json({ error: "bad_signature" }, { status: 401 });
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      return Response.json({ error: "invalid_json" }, { status: 400 });
    }
    const n = await applyWaStatuses(hook.tenantId, parseStatusWebhook(body));
    // M24: a buyer who replies STOP gets no more marketing (consent withdrawn, audited).
    const stops = await applyWhatsappStops(hook.tenantId, parseStopReplies(body, STOP_WORDS));
    // M29: buyer messages go to the firm's inbox, on the lead for that number (or a new lead).
    const got = await receiveWaMessages(hook.tenantId, parseInboundMessages(body));
    return Response.json({ ok: true, updated: n, optedOut: stops, received: got.stored });
  },
});
