import "server-only";
import { randomBytes } from "node:crypto";
import { fakeAllowed } from "./whatsapp";

export type ExotelCredentials = {
  accountSid: string;
  subdomain: string;
  apiKey: string;
  apiToken: string;
  callerId: string;
};

export type Dialer =
  { kind: "exotel"; creds: ExotelCredentials } | { kind: "fake" } | { kind: "none" };

export function pickDialer(creds: ExotelCredentials | null): Dialer {
  if (creds) return { kind: "exotel", creds };
  return fakeAllowed() ? { kind: "fake" } : { kind: "none" };
}

export class CallError extends Error {
  constructor(readonly code: string) {
    super(`call ${code}`);
  }
}

/**
 * Bridge call: the provider rings the agent first, then connects the buyer, showing the firm's
 * virtual number on both sides. Neither number reaches the browser. Returns the provider call id.
 */
export async function bridgeCall(
  dialer: Dialer,
  call: { agent: string; buyer: string; statusUrl: string | null },
): Promise<string> {
  if (dialer.kind === "none") throw new CallError("not_configured");
  if (dialer.kind === "fake") return `FAKECALL${randomBytes(10).toString("hex")}`;
  const c = dialer.creds;
  const form = new URLSearchParams({
    From: call.agent,
    To: call.buyer,
    CallerId: c.callerId,
    Record: "false",
  });
  if (call.statusUrl) {
    form.set("StatusCallback", call.statusUrl);
    form.append("StatusCallbackEvents[0]", "terminal");
  }
  const host = /^[\w.-]+$/.test(c.subdomain) ? c.subdomain : "api.exotel.com";
  const res = await fetch(
    `https://${host}/v1/Accounts/${encodeURIComponent(c.accountSid)}/Calls/connect.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${c.apiKey}:${c.apiToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form,
      signal: AbortSignal.timeout(10_000),
    },
  );
  const body = (await res.json().catch(() => ({}))) as { Call?: { Sid?: string } };
  if (!res.ok || !body.Call?.Sid) throw new CallError(String(res.status));
  return body.Call.Sid;
}

/** Exotel's terminal status callback (form fields). */
export type CallStatusUpdate = {
  providerCallId: string;
  status: "completed" | "no_answer" | "busy" | "failed";
  durationSeconds: number | null;
};

export function parseCallStatus(fields: Record<string, string>): CallStatusUpdate | null {
  const id = fields.CallSid;
  if (!id || id.length > 128) return null;
  const raw = (fields.Status ?? fields.DialCallStatus ?? "").toLowerCase();
  const status =
    raw === "completed"
      ? "completed"
      : raw === "no-answer"
        ? "no_answer"
        : raw === "busy"
          ? "busy"
          : raw === "failed" || raw === "canceled"
            ? "failed"
            : null;
  if (!status) return null;
  const d = Number(fields.ConversationDuration ?? fields.DialCallDuration ?? fields.Duration);
  return {
    providerCallId: id,
    status,
    durationSeconds: Number.isFinite(d) && d >= 0 ? Math.round(d) : null,
  };
}
