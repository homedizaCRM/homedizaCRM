import "server-only";
import { sql } from "drizzle-orm";
import { rateLimitDb } from "@/server/db/client";
import { RateLimitedError } from "@/server/ops/errors";

export type Limit = { limit: number; windowSeconds: number };

/** Common limits. Keys are built from hashed identifiers or IPs, never raw PII. */
export const LIMITS = {
  invite: { limit: 30, windowSeconds: 3600 },
  inviteAccept: { limit: 10, windowSeconds: 600 },
  mfaVerify: { limit: 8, windowSeconds: 600 },
  publicForm: { limit: 20, windowSeconds: 600 },
  export: { limit: 10, windowSeconds: 3600 },
  signup: { limit: 5, windowSeconds: 3600 },
  /** Per email (blind-indexed). The per-IP limit in Better Auth is looser because a whole office often shares one IP. */
  passwordSignIn: { limit: 10, windowSeconds: 900 },
  passwordReset: { limit: 3, windowSeconds: 3600 },
} satisfies Record<string, Limit>;

/** Fixed-window counter in Postgres (shared by every app instance). Throws RateLimitedError. */
export async function consume(key: string, { limit, windowSeconds }: Limit) {
  const res = await rateLimitDb().execute<{ tokens: number; retry: number }>(sql`
    INSERT INTO rate_limits (key, tokens, reset_at)
    VALUES (${key}, 1, now() + make_interval(secs => ${windowSeconds}))
    ON CONFLICT (key) DO UPDATE SET
      tokens   = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.tokens + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at <= now() THEN now() + make_interval(secs => ${windowSeconds}) ELSE rate_limits.reset_at END
    RETURNING tokens, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (reset_at - now()))))::int AS retry`);
  const row = res.rows[0];
  if (row && row.tokens > limit) throw new RateLimitedError(row.retry);
}

/** Like consume(), but returns false instead of throwing (for flows that must not reveal the limit). */
export async function tryConsume(key: string, limit: Limit): Promise<boolean> {
  try {
    await consume(key, limit);
    return true;
  } catch (e) {
    if (e instanceof RateLimitedError) return false;
    throw e;
  }
}
