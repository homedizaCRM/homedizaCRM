import "server-only";
import { randomBytes } from "node:crypto";
import { env } from "@/server/env";
import { INBOUND_MAX, type MediaType } from "@/lib/whatsapp-inbox";

const GRAPH = "https://graph.facebook.com/v21.0";

export type WaCredentials = { phoneNumberId: string; token: string };
export type WaSend = {
  to: string; // E.164
  template: string;
  language: string;
  params: string[];
};

/** Which sender a firm gets: its own Cloud API number, the fake one outside production, or none. */
export type WaSender = { kind: "meta"; creds: WaCredentials } | { kind: "fake" } | { kind: "none" };

export const fakeAllowed = () => ["development", "test", "demo"].includes(env().APP_ENV);

export function pickSender(creds: WaCredentials | null): WaSender {
  if (creds) return { kind: "meta", creds };
  return fakeAllowed() ? { kind: "fake" } : { kind: "none" };
}

export class WaError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(`whatsapp ${code}`);
  }
}

/**
 * Send an approved template through the WhatsApp Business Cloud API. Returns the provider's message
 * id, which the status webhook reports back. The token goes in the header, never the URL; errors
 * carry the provider code only, never the recipient.
 */
export async function sendTemplate(sender: WaSender, msg: WaSend): Promise<string> {
  if (sender.kind === "none") throw new WaError("not_configured", false);
  if (sender.kind === "fake") {
    if (msg.to.endsWith("0000")) throw new WaError("131026 undeliverable", false);
    return `wamid.FAKE${randomBytes(12).toString("hex")}`;
  }
  const res = await fetch(`${GRAPH}/${encodeURIComponent(sender.creds.phoneNumberId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sender.creds.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: msg.to.replace(/^\+/, ""),
      type: "template",
      template: {
        name: msg.template,
        language: { code: msg.language },
        components: msg.params.length
          ? [{ type: "body", parameters: msg.params.map((text) => ({ type: "text", text })) }]
          : [],
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    messages?: { id?: string }[];
    error?: { code?: number; error_subcode?: number };
  };
  if (!res.ok || !body.messages?.[0]?.id) {
    const code = String(body.error?.code ?? res.status);
    throw new WaError(code, res.status >= 500 || res.status === 429);
  }
  return body.messages[0].id;
}

/**
 * M29: a free text reply. WhatsApp accepts it only within 24 hours of the buyer's last message (the
 * caller checks this first; the provider refuses it with 131047 otherwise).
 */
export async function sendText(sender: WaSender, msg: { to: string; body: string }) {
  if (sender.kind === "none") throw new WaError("not_configured", false);
  if (sender.kind === "fake") {
    if (msg.to.endsWith("0000")) throw new WaError("131026 undeliverable", false);
    return `wamid.FAKE${randomBytes(12).toString("hex")}`;
  }
  const res = await fetch(`${GRAPH}/${encodeURIComponent(sender.creds.phoneNumberId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sender.creds.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: msg.to.replace(/^\+/, ""),
      type: "text",
      text: { body: msg.body, preview_url: false },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    messages?: { id?: string }[];
    error?: { code?: number };
  };
  if (!res.ok || !body.messages?.[0]?.id) {
    const code = String(body.error?.code ?? res.status);
    throw new WaError(code, res.status >= 500 || res.status === 429);
  }
  return body.messages[0].id;
}

/** Fill {{1}}, {{2}} … in a template body. */
export function renderTemplate(body: string, params: string[]) {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => params[Number(n) - 1] ?? "");
}

/** Highest placeholder number in a body ({{3}} → 3). */
export function placeholderCount(body: string) {
  let max = 0;
  for (const m of body.matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** Map a Cloud API status webhook into simple updates. Unknown shapes are ignored. */
export type WaStatusUpdate = {
  providerMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  at: Date;
  error: string | null;
};

export function parseStatusWebhook(body: unknown): WaStatusUpdate[] {
  const out: WaStatusUpdate[] = [];
  const entries = (body as { entry?: unknown[] } | null)?.entry;
  if (!Array.isArray(entries)) return out;
  for (const e of entries) {
    const changes = (e as { changes?: unknown[] }).changes;
    if (!Array.isArray(changes)) continue;
    for (const c of changes) {
      const statuses = (c as { value?: { statuses?: unknown[] } }).value?.statuses;
      if (!Array.isArray(statuses)) continue;
      for (const s of statuses) {
        const v = s as {
          id?: unknown;
          status?: unknown;
          timestamp?: unknown;
          errors?: { code?: unknown; title?: unknown }[];
        };
        if (typeof v.id !== "string" || v.id.length > 128) continue;
        if (
          v.status !== "sent" &&
          v.status !== "delivered" &&
          v.status !== "read" &&
          v.status !== "failed"
        )
          continue;
        const ts = Number(v.timestamp);
        const err = v.errors?.[0];
        out.push({
          providerMessageId: v.id,
          status: v.status,
          at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date(),
          error:
            v.status === "failed"
              ? `${String(err?.code ?? "")} ${typeof err?.title === "string" ? err.title.slice(0, 80) : ""}`.trim() ||
                "failed"
              : null,
        });
      }
    }
  }
  return out;
}

/**
 * M24: incoming buyer messages that ask to stop (text "STOP" or a quick-reply button). Only the
 * sender's number and the words are read; the number is turned into a blind index straight away.
 */
export function parseStopReplies(body: unknown, words: Set<string>): string[] {
  const out: string[] = [];
  const entries = (body as { entry?: unknown[] } | null)?.entry;
  if (!Array.isArray(entries)) return out;
  for (const e of entries) {
    const changes = (e as { changes?: unknown[] }).changes;
    if (!Array.isArray(changes)) continue;
    for (const c of changes) {
      const msgs = (c as { value?: { messages?: unknown[] } }).value?.messages;
      if (!Array.isArray(msgs)) continue;
      for (const m of msgs) {
        const v = m as {
          from?: unknown;
          text?: { body?: unknown };
          button?: { text?: unknown };
          interactive?: { button_reply?: { title?: unknown } };
        };
        if (typeof v.from !== "string" || !/^\d{8,15}$/.test(v.from)) continue;
        const said = [v.text?.body, v.button?.text, v.interactive?.button_reply?.title].find(
          (x): x is string => typeof x === "string",
        );
        if (!said || said.length > 40) continue;
        if (words.has(said.trim().toUpperCase().replace(/\s+/g, " "))) out.push(v.from);
      }
    }
  }
  return out;
}

/** M29: one message a buyer sent to the firm's number. */
export type WaInbound = {
  providerMessageId: string;
  /** Digits only, as WhatsApp sends it (country code first, no "+"). */
  from: string;
  at: Date;
  /** The buyer's WhatsApp profile name, when given (used only to name a new lead). */
  profileName: string | null;
  kind: "text" | "media";
  /** Text, button title or media caption; null for media without a caption. */
  text: string | null;
  mediaType: MediaType | null;
};

const MEDIA: Record<string, MediaType> = {
  image: "image",
  document: "document",
  audio: "audio",
  voice: "audio",
  video: "video",
  sticker: "sticker",
  location: "location",
  contacts: "contacts",
};

const str = (v: unknown) => (typeof v === "string" ? v : null);

/**
 * M29: buyer messages in a Cloud API webhook. Reactions and system notices are skipped; media is
 * kept as its type and caption only (the file is never downloaded). Unknown shapes are ignored.
 */
export function parseInboundMessages(body: unknown): WaInbound[] {
  const out: WaInbound[] = [];
  const entries = (body as { entry?: unknown[] } | null)?.entry;
  if (!Array.isArray(entries)) return out;
  for (const e of entries) {
    const changes = (e as { changes?: unknown[] }).changes;
    if (!Array.isArray(changes)) continue;
    for (const c of changes) {
      const value = (c as { value?: { messages?: unknown[]; contacts?: unknown[] } }).value;
      const msgs = value?.messages;
      if (!Array.isArray(msgs)) continue;
      const names = new Map<string, string>();
      if (Array.isArray(value?.contacts))
        for (const ct of value.contacts) {
          const v = ct as { wa_id?: unknown; profile?: { name?: unknown } };
          const id = str(v.wa_id);
          const name = str(v.profile?.name);
          if (id && name) names.set(id, name.slice(0, 80));
        }
      for (const m of msgs) {
        const v = m as Record<string, unknown> & {
          text?: { body?: unknown };
          button?: { text?: unknown };
          interactive?: { button_reply?: { title?: unknown }; list_reply?: { title?: unknown } };
        };
        const id = str(v.id);
        const from = str(v.from);
        const type = str(v.type) ?? "";
        if (!id || id.length > 128 || !from || !/^\d{8,15}$/.test(from)) continue;
        if (type === "reaction" || type === "system" || type === "ephemeral") continue;
        const ts = Number(v.timestamp);
        const at = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date();
        let text: string | null = null;
        let mediaType: MediaType | null = null;
        if (type === "text") text = str(v.text?.body);
        else if (type === "button") text = str(v.button?.text);
        else if (type === "interactive")
          text = str(v.interactive?.button_reply?.title) ?? str(v.interactive?.list_reply?.title);
        else {
          mediaType = MEDIA[type] ?? "other";
          const part = v[type] as { caption?: unknown; name?: unknown } | undefined;
          text = str(part?.caption) ?? (type === "location" ? str(part?.name) : null);
        }
        if (!mediaType && !text?.trim()) continue;
        out.push({
          providerMessageId: id,
          from,
          at,
          profileName: names.get(from) ?? null,
          kind: mediaType ? "media" : "text",
          text: text ? text.slice(0, INBOUND_MAX) : null,
          mediaType,
        });
      }
    }
  }
  return out;
}
