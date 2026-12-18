import { createHmac, hkdfSync } from "node:crypto";

/**
 * Blind index for equality search over encrypted values: HMAC-SHA256 under a key derived per scope
 * (a tenant id, or "platform"), so the same phone number hashes differently in two tenants.
 * Callers must normalise first (E.164 phone, lower-cased email).
 */
export type BlindIndexKind = "phone" | "email" | "identifier";

const keyCache = new Map<string, Buffer>();

function derive(secret: Buffer, scope: string, kind: BlindIndexKind): Buffer {
  const k = `${scope}:${kind}`;
  let key = keyCache.get(k);
  if (!key) {
    key = Buffer.from(
      hkdfSync("sha256", secret, Buffer.from(scope), Buffer.from(`hdz-blind-index:${kind}`), 32),
    );
    keyCache.set(k, key);
  }
  return key;
}

export function blindIndexWith(
  secret: Buffer,
  scope: string,
  kind: BlindIndexKind,
  normalised: string,
): string {
  return createHmac("sha256", derive(secret, scope, kind))
    .update(normalised, "utf8")
    .digest("base64url");
}
