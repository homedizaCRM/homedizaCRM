import "server-only";
import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";

export type ChainReport = { total: number; badHash: number; badLink: number; ok: boolean };

/**
 * Recompute the audit hash chain for the tenant bound to `tx` (RLS limits rows to that tenant).
 * Must match audit_events_chain() in drizzle/0002_m1_security.sql.
 */
export async function verifyAuditChain(tx: Tx): Promise<ChainReport> {
  const r = await tx.execute<{ total: string; bad_hash: string; bad_link: string }>(sql`
    SELECT count(*) AS total,
      count(*) FILTER (WHERE hash IS DISTINCT FROM encode(sha256(convert_to(concat_ws('|',
        coalesce(prev_hash, ''), id::text, tenant_id::text,
        to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
        coalesce(actor_user_id::text, ''), actor_kind::text, action, entity_type,
        coalesce(entity_id, ''), coalesce(before::text, ''), coalesce(after::text, ''),
        coalesce(ip, ''), coalesce(user_agent, '')
      ), 'UTF8')), 'hex')) AS bad_hash,
      count(*) FILTER (WHERE prev_hash IS DISTINCT FROM expected_prev) AS bad_link
    FROM (
      SELECT *, lag(hash) OVER (ORDER BY at, seq) AS expected_prev FROM audit_events
    ) chain`);
  const row = r.rows[0] ?? { total: "0", bad_hash: "0", bad_link: "0" };
  const report = {
    total: Number(row.total),
    badHash: Number(row.bad_hash),
    badLink: Number(row.bad_link),
  };
  return { ...report, ok: report.badHash === 0 && report.badLink === 0 };
}
