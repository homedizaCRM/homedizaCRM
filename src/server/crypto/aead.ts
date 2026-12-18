import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM with a random 96-bit IV. Output: `v1.<keyVersion>.<iv>.<ciphertext>.<tag>` (base64url).
 * The AAD binds a ciphertext to its tenant, table and column, so it cannot be copied elsewhere.
 */
const FORMAT = "v1";

export function seal(key: Buffer, keyVersion: number, plaintext: string, aad: string): string {
  if (key.length !== 32) throw new Error("AES-256 key must be 32 bytes");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    FORMAT,
    String(keyVersion),
    iv.toString("base64url"),
    ct.toString("base64url"),
    tag.toString("base64url"),
  ].join(".");
}

export function keyVersionOf(payload: string): number {
  const [fmt, ver] = payload.split(".");
  if (fmt !== FORMAT || !ver || !/^\d+$/.test(ver))
    throw new Error("Unrecognised ciphertext format");
  return Number(ver);
}

export function open(key: Buffer, payload: string, aad: string): string {
  const parts = payload.split(".");
  if (parts.length !== 5 || parts[0] !== FORMAT) throw new Error("Unrecognised ciphertext format");
  const [, , ivB, ctB, tagB] = parts as [string, string, string, string, string];
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB, "base64url"));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(tagB, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ctB, "base64url")), decipher.final()]).toString(
    "utf8",
  );
}

/** Wrap raw key bytes with a KEK (local provider). AAD = canonical encryption context. */
export function wrapBytes(kek: Buffer, dek: Buffer, context: string): string {
  return seal(kek, 0, dek.toString("base64"), context);
}

export function unwrapBytes(kek: Buffer, wrapped: string, context: string): Buffer {
  return Buffer.from(open(kek, wrapped, context), "base64");
}
