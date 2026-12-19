import { z } from "zod";
import {
  parseGoogle,
  parseMetaWebhook,
  parseMissedCall,
  parseWebForm,
  parseWebhook,
  readInboundEmail,
} from "@/server/inbound/parsers";
import {
  receiveInbound,
  resolveSource,
  safeEqual,
  tokenSecret,
  verifyMetaSignature,
  type ResolvedSource,
} from "@/server/domain/inbound";
import { env } from "@/server/env";
import { scheduleInbound } from "@/server/jobs/inbound";
import { defineRoute } from "@/server/ops/route";
import { consume } from "@/server/ratelimit";
import { MAX_INBOUND_BYTES } from "@/lib/lead-options";

export const dynamic = "force-dynamic";

const input = z.looseObject({ token: z.string().min(10).max(120) });
const EXEMPT =
  "Public lead intake. The tenant comes only from the server-verified source token (blind-index lookup inside that tenant under RLS); covered by test/db/inbound.test.ts.";
const LIMIT = { limit: 120, windowSeconds: 60 };
/** Per source, so one noisy integration cannot flood a firm. */
const SOURCE_LIMIT = { limit: 2000, windowSeconds: 3600 };

const notFound = () => Response.json({ error: "not_found" }, { status: 404 });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type" };

class TooLarge extends Error {}

async function readText(req: Request): Promise<string> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_INBOUND_BYTES) throw new TooLarge();
  const text = await req.text();
  if (text.length > MAX_INBOUND_BYTES) throw new TooLarge();
  return text;
}

/** JSON, form-encoded or multipart (email services) into a plain object of strings. */
async function readBody(
  req: Request,
): Promise<{ raw: string; json: unknown; fields: Record<string, unknown> }> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_INBOUND_BYTES * 4) throw new TooLarge();
    const fd = await req.formData();
    const fields: Record<string, unknown> = {};
    for (const [k, v] of fd.entries()) if (typeof v === "string") fields[k] = v.slice(0, 100_000);
    return { raw: "", json: fields, fields };
  }
  const raw = await readText(req);
  if (type.includes("application/json")) {
    let json: unknown = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
    const fields =
      typeof json === "object" && json && !Array.isArray(json)
        ? (json as Record<string, unknown>)
        : {};
    return { raw, json, fields };
  }
  const fields = Object.fromEntries(new URLSearchParams(raw).entries());
  return { raw, json: fields, fields };
}

async function accept(
  source: ResolvedSource,
  body: unknown,
  externalId: string | null,
  requestId: string,
) {
  const r = await receiveInbound(source, { body }, externalId, requestId);
  if (!r.duplicate) await scheduleInbound(source.tenantId, r.id);
  return r;
}

async function handle(req: Request, token: string, requestId: string): Promise<Response> {
  const source = await resolveSource(token);
  if (!source) return notFound();
  await consume(`inbound:${source.id}`, SOURCE_LIMIT);
  const url = new URL(req.url);
  const query = Object.fromEntries(url.searchParams.entries());

  try {
    switch (source.channel) {
      case "meta": {
        if (req.method === "GET") {
          // Webhook verification handshake: the verify token is the secret part of our token.
          const ok =
            query["hub.mode"] === "subscribe" &&
            safeEqual(query["hub.verify_token"] ?? "", tokenSecret(token));
          return ok
            ? new Response(String(query["hub.challenge"] ?? "").slice(0, 200), { status: 200 })
            : Response.json({ error: "forbidden" }, { status: 403 });
        }
        const { raw, json } = await readBody(req);
        if (!(await verifyMetaSignature(source, raw, req.headers.get("x-hub-signature-256"))))
          return Response.json({ error: "bad_signature" }, { status: 401 });
        for (const ref of parseMetaWebhook(json))
          await accept(source, ref, ref.leadgenId, requestId);
        return Response.json({ ok: true });
      }
      case "google_ads": {
        if (req.method !== "POST") return notFound();
        const { json } = await readBody(req);
        const { lead, googleKey } = parseGoogle(json);
        if (!googleKey || !safeEqual(googleKey, tokenSecret(token)))
          return Response.json({ error: "bad_key" }, { status: 401 });
        await accept(source, json, lead.externalId, requestId);
        return Response.json({});
      }
      case "web_form": {
        if (req.method !== "POST") return notFound();
        const { fields } = await readBody(req);
        const isJson = (req.headers.get("content-type") ?? "").includes("json");
        // Bots that fill the hidden field get the same answer, and nothing is stored.
        if (!parseWebForm(fields).bot) await accept(source, fields, null, requestId);
        if (isJson) return Response.json({ ok: true }, { headers: cors });
        return Response.redirect(new URL(`/f/${token}?sent=1`, env().APP_URL), 303);
      }
      case "missed_call": {
        const fields = req.method === "GET" ? query : (await readBody(req)).fields;
        const lead = parseMissedCall(fields);
        await accept(source, fields, lead.externalId, requestId);
        return Response.json({ ok: true });
      }
      case "portal_email": {
        if (req.method !== "POST") return notFound();
        const { fields } = await readBody(req);
        await accept(source, fields, readInboundEmail(fields).messageId, requestId);
        return Response.json({ ok: true }, { status: 202 });
      }
      case "webhook": {
        if (req.method !== "POST") return notFound();
        const { json } = await readBody(req);
        if (typeof json !== "object" || !json)
          return Response.json({ error: "invalid_json" }, { status: 400 });
        await accept(source, json, parseWebhook(json).externalId, requestId);
        return Response.json({ ok: true }, { status: 202, headers: cors });
      }
    }
  } catch (e) {
    if (e instanceof TooLarge) return Response.json({ error: "too_large" }, { status: 413 });
    throw e;
  }
}

export const POST = defineRoute({
  name: "inbound.receive",
  method: "POST",
  input,
  auth: "public",
  rateLimit: LIMIT,
  skipOriginCheck: true,
  rawBody: true,
  probe: null,
  probeExemptReason: EXEMPT,
  handler: ({ input, req, meta }) => handle(req, input.token, meta.requestId),
});

export const GET = defineRoute({
  name: "inbound.receive.get",
  method: "GET",
  input,
  auth: "public",
  rateLimit: LIMIT,
  skipOriginCheck: true,
  rawBody: true,
  probe: null,
  probeExemptReason: EXEMPT,
  handler: ({ input, req, meta }) => handle(req, input.token, meta.requestId),
});

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...cors, "Access-Control-Allow-Methods": "POST" },
  });
}
