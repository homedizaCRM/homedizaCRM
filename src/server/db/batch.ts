import "server-only";
import { sql, type SQLWrapper } from "drizzle-orm";
import type { Tx } from "./client";

/**
 * Several one-value reads in one database trip: `select (q1) as "a", (q2) as "b", ...` in the
 * caller's transaction, so the same tenant binding, row-level security and snapshot apply. Each
 * query must return at most one row of one column (a count, a sum, a flag, a name); no row gives
 * null. Use it where a screen asks many small questions one after another: on the live site each
 * question is a round trip of about 2 ms.
 */
export async function oneTrip<K extends string>(
  tx: Tx,
  queries: Record<K, SQLWrapper>,
): Promise<Record<K, unknown>> {
  const keys = Object.keys(queries) as K[];
  if (keys.length === 0) return {} as Record<K, unknown>;
  const cols = sql.join(
    keys.map((k) => sql`(${queries[k]}) as ${sql.identifier(k)}`),
    sql`, `,
  );
  const res = await tx.execute(sql`select ${cols}`);
  const row = (res.rows[0] ?? {}) as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => [k, row[k] ?? null])) as Record<K, unknown>;
}

/** oneTrip for counts and integer sums: every value as a number (null and no row as 0). */
export async function countsInOneTrip<K extends string>(
  tx: Tx,
  queries: Record<K, SQLWrapper>,
): Promise<Record<K, number>> {
  const raw = await oneTrip(tx, queries);
  const out = {} as Record<K, number>;
  for (const k of Object.keys(queries) as K[]) {
    const v = raw[k];
    out[k] = v === null || v === undefined ? 0 : Number(v);
  }
  return out;
}
