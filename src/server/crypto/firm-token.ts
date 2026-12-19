import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { env } from "@/server/env";

/**
 * Server-signed reference to a firm for the platform view (ADR 0017). The browser never sends a raw
 * tenant id: it sends back a token this server issued to one platform admin, for one firm, for one
 * hour. The tenant id inside is trusted only after the signature, the admin and the expiry check out.
 */
const TTL_MS = 60 * 60 * 1000;
let key: Buffer | null = null;

function signingKey(): Buffer {
  key ??= Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(env().BLIND_INDEX_SECRET, "base64"),
      Buffer.from("platform"),
      Buffer.from("hdz-platform-firm-token"),
      32,
    ),
  );
  return key;
}

const mac = (userId: string, tenantId: string, exp: number) =>
  createHmac("sha256", signingKey()).update(`${userId}|${tenantId}|${exp}`).digest();

export function signFirmToken(userId: string, tenantId: string, now = Date.now()): string {
  const exp = now + TTL_MS;
  return `${tenantId}.${exp}.${mac(userId, tenantId, exp).toString("base64url")}`;
}

/** The tenant id, or null if the token is forged, expired, or was issued to someone else. */
export function verifyFirmToken(userId: string, token: string, now = Date.now()): string | null {
  const m = /^([0-9a-f-]{36})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const [, tenantId, expRaw, sig] = m as unknown as [string, string, string, string];
  const exp = Number(expRaw);
  if (!Number.isSafeInteger(exp) || exp < now) return null;
  const want = mac(userId, tenantId, exp);
  const got = Buffer.from(sig, "base64url");
  return got.length === want.length && timingSafeEqual(got, want) ? tenantId : null;
}
