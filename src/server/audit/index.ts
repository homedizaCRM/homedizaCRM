import "server-only";
import { auditEvents } from "@/server/db/schema";
import type { Tx } from "@/server/db/client";

export type AuditActor = {
  tenantId: string;
  userId: string | null;
  kind: "user" | "system" | "webhook";
  ip?: string | null;
  userAgent?: string | null;
  deviceId?: string | null;
  requestId?: string | null;
};

export type AuditEvent = {
  /** Verb-like, dot separated: "member.invite", "settings.update", "export.run" */
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
};

/** Keys that must never appear in an audit diff in plaintext. */
const PII_KEYS =
  /(^|_)(phone|email|pan|aadhaar|bank|ifsc|account_?number|address|secret|token|otp|password)/i;

/** Already-masked forms that may be stored: 98XXXXXX21, a••••@example.com */
const MASKED = /^(\d{2}X{4,}\d{2}|[^@\s]•{2,}@[^\s]+)$/;

/** Replace values of PII-looking keys with a marker. Values should already be masked by callers. */
export function redact(
  obj: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!obj) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/Enc$|_enc$|Hash$|_hash$/.test(k)) continue;
    if (PII_KEYS.test(k) && typeof v === "string" && !MASKED.test(v)) {
      out[k] = "[redacted]";
    } else if (v instanceof Date) {
      out[k] = v.toISOString();
    } else if (typeof v === "bigint") {
      out[k] = v.toString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** Only the keys that changed, for update diffs. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k];
      a[k] = after[k];
    }
  }
  return { before: b, after: a };
}

/**
 * Append an audit event in the caller's transaction, so the change and its record commit together.
 * The DB trigger fills the timestamp and hash chain.
 */
export async function record(tx: Tx, actor: AuditActor, e: AuditEvent) {
  await tx.insert(auditEvents).values({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorKind: actor.kind,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId ?? null,
    before: redact(e.before),
    after: redact(e.after),
    ip: actor.ip ?? null,
    userAgent: actor.userAgent?.slice(0, 400) ?? null,
    deviceId: actor.deviceId ?? null,
    requestId: actor.requestId ?? null,
  });
}

export const audit = { record, redact, diff };
