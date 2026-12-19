import { z } from "zod";
import { applyCallStatus, resolveHook } from "@/server/domain/followups";
import { tokenTenant } from "@/server/domain/inbound";
import { parseCallStatus } from "@/server/integrations/telephony";
import { defineRoute } from "@/server/ops/route";

export const dynamic = "force-dynamic";

const input = z.looseObject({ token: z.string().min(10).max(120) });

/**
 * Telephony status callback (Exotel posts form fields when a bridge call ends). Exotel does not
 * sign callbacks, so the per-firm secret token in the URL is the proof; it is rotated in Settings.
 */
export const POST = defineRoute({
  name: "hooks.telephony.status",
  method: "POST",
  input,
  auth: "public",
  rateLimit: { limit: 600, windowSeconds: 60 },
  skipOriginCheck: true,
  rawBody: true,
  probe: null,
  probeExemptReason:
    "Telephony status callback. The tenant comes only from the server-verified hook token (blind-index match in that tenant's settings under RLS); covered by test/db/followups.test.ts.",
  handler: async ({ input, req }) => {
    const hook = await resolveHook("tel", input.token, tokenTenant(input.token));
    if (!hook) return Response.json({ error: "not_found" }, { status: 404 });
    const raw = (await req.text()).slice(0, 20_000);
    const type = req.headers.get("content-type") ?? "";
    let fields: Record<string, string> = {};
    if (type.includes("json")) {
      try {
        const j = JSON.parse(raw) as Record<string, unknown>;
        for (const [k, v] of Object.entries(j)) if (typeof v === "string") fields[k] = v;
      } catch {
        return Response.json({ error: "invalid_json" }, { status: 400 });
      }
    } else fields = Object.fromEntries(new URLSearchParams(raw).entries());
    const u = parseCallStatus(fields);
    if (u) await applyCallStatus(hook.tenantId, u);
    return Response.json({ ok: true });
  },
});
