import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { authDb } from "@/server/db/client";
import { platformKeys, tenantKeys } from "@/server/db/schema";
import { env } from "@/server/env";
import { normalizeEmail, normalizePhone } from "@/lib/phone";
import { keyVersionOf, open, seal } from "./aead";
import { blindIndexWith, type BlindIndexKind } from "./blind-index";
import { keyProvider } from "./key-provider";

/**
 * Field-level envelope encryption.
 *
 *   tenant DEK (random 32 bytes) --wrapped by KMS, context {tenant}--> tenant_keys.wrapped_dek
 *   field value --AES-256-GCM(DEK, AAD = tenant|table|column)--> *_enc column
 *
 * Unwrapped DEKs are cached in memory for a few minutes to keep KMS calls low.
 */
const DEK_TTL_MS = 5 * 60_000;
type CachedKey = { key: Buffer; expires: number };
const dekCache = new Map<string, CachedKey>();

function cacheGet(k: string) {
  const hit = dekCache.get(k);
  if (hit && hit.expires > Date.now()) return hit.key;
  dekCache.delete(k);
  return undefined;
}
function cacheSet(k: string, key: Buffer) {
  dekCache.set(k, { key, expires: Date.now() + DEK_TTL_MS });
}

export type FieldRef = { table: string; column: string };
const aadFor = (scope: string, f: FieldRef) => `${scope}|${f.table}|${f.column}`;

// ---- Tenant keys ------------------------------------------------------------------------------

/** Create version 1 of a tenant's data key. Called once, when the tenant is created. */
export async function createTenantKey(tx: Tx, tenantId: string) {
  const dek = randomBytes(32);
  const wrapped = await keyProvider().wrap(dek, { tenant: tenantId });
  await tx.insert(tenantKeys).values({ tenantId, version: 1, wrappedDek: wrapped });
  cacheSet(`t:${tenantId}:1`, dek);
}

async function tenantDek(
  tx: Tx,
  tenantId: string,
  version?: number,
): Promise<{ key: Buffer; version: number }> {
  if (version !== undefined) {
    const cached = cacheGet(`t:${tenantId}:${version}`);
    if (cached) return { key: cached, version };
  }
  const rows = await tx
    .select()
    .from(tenantKeys)
    .where(
      version === undefined
        ? eq(tenantKeys.tenantId, tenantId)
        : and(eq(tenantKeys.tenantId, tenantId), eq(tenantKeys.version, version)),
    )
    .orderBy(desc(tenantKeys.version))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error("No data key for tenant");
  const cached = cacheGet(`t:${tenantId}:${row.version}`);
  if (cached) return { key: cached, version: row.version };
  const key = await keyProvider().unwrap(row.wrappedDek, { tenant: tenantId });
  cacheSet(`t:${tenantId}:${row.version}`, key);
  return { key, version: row.version };
}

export async function encryptField(
  tx: Tx,
  tenantId: string,
  field: FieldRef,
  plaintext: string,
): Promise<string> {
  const { key, version } = await tenantDek(tx, tenantId);
  return seal(key, version, plaintext, aadFor(tenantId, field));
}

export async function decryptField(
  tx: Tx,
  tenantId: string,
  field: FieldRef,
  payload: string,
): Promise<string> {
  const { key } = await tenantDek(tx, tenantId, keyVersionOf(payload));
  return open(key, payload, aadFor(tenantId, field));
}

export async function encryptOptional(
  tx: Tx,
  tenantId: string,
  field: FieldRef,
  v: string | null | undefined,
) {
  return v ? encryptField(tx, tenantId, field, v) : null;
}
export async function decryptOptional(
  tx: Tx,
  tenantId: string,
  field: FieldRef,
  v: string | null | undefined,
) {
  return v ? decryptField(tx, tenantId, field, v) : null;
}

// ---- Platform key (identity tables: login email/phone, TOTP seeds) ------------------------------

async function platformDek(version?: number): Promise<{ key: Buffer; version: number }> {
  if (version !== undefined) {
    const cached = cacheGet(`p:${version}`);
    if (cached) return { key: cached, version };
  }
  const db = authDb();
  let rows = await db
    .select()
    .from(platformKeys)
    .where(version === undefined ? undefined : eq(platformKeys.version, version))
    .orderBy(desc(platformKeys.version))
    .limit(1);
  if (!rows[0] && version === undefined) {
    const dek = randomBytes(32);
    const wrapped = await keyProvider().wrap(dek, { scope: "platform" });
    await db.insert(platformKeys).values({ version: 1, wrappedDek: wrapped }).onConflictDoNothing();
    rows = await db.select().from(platformKeys).orderBy(desc(platformKeys.version)).limit(1);
  }
  const row = rows[0];
  if (!row) throw new Error("No platform data key");
  const cached = cacheGet(`p:${row.version}`);
  if (cached) return { key: cached, version: row.version };
  const key = await keyProvider().unwrap(row.wrappedDek, { scope: "platform" });
  cacheSet(`p:${row.version}`, key);
  return { key, version: row.version };
}

export async function encryptPlatform(field: FieldRef, plaintext: string) {
  const { key, version } = await platformDek();
  return seal(key, version, plaintext, aadFor("platform", field));
}

export async function decryptPlatform(field: FieldRef, payload: string) {
  const { key } = await platformDek(keyVersionOf(payload));
  return open(key, payload, aadFor("platform", field));
}

// ---- Blind indexes ----------------------------------------------------------------------------

const secret = () => Buffer.from(env().BLIND_INDEX_SECRET, "base64");

/** scope = tenant id, or "platform" for identity tables. Value must already be normalised. */
export function blindIndex(scope: string, kind: BlindIndexKind, normalised: string) {
  return blindIndexWith(secret(), scope, kind, normalised);
}

export function emailHash(scope: string, email: string) {
  return blindIndex(scope, "email", normalizeEmail(email));
}

export function phoneHash(scope: string, phone: string) {
  const e164 = normalizePhone(phone);
  if (!e164) throw new Error("Invalid phone number");
  return blindIndex(scope, "phone", e164);
}
