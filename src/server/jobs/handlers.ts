import "server-only";
import { and, isNotNull, lt, or } from "drizzle-orm";
import { record } from "@/server/audit";
import { verifyAuditChain } from "@/server/audit/verify";
import { withTenant } from "@/server/db/client";
import { invites } from "@/server/db/schema";

/** Days after an invite expires, is accepted or revoked before its encrypted email is deleted. */
export const INVITE_RETENTION_DAYS = 30;

/**
 * Per-tenant retention sweep. M1 holds personal data only in invites and memberships; later
 * milestones add leads, contacts, inbound payloads and recordings here using tenant_settings.retention.
 * The audit log is append-only and is never swept.
 */
export async function runRetentionSweep(tenantId: string, now = new Date()) {
  const cutoff = new Date(now.getTime() - INVITE_RETENTION_DAYS * 86_400_000);
  return withTenant({ tenantId }, async (tx) => {
    const removed = await tx
      .delete(invites)
      .where(
        or(
          lt(invites.expiresAt, cutoff),
          and(isNotNull(invites.acceptedAt), lt(invites.acceptedAt, cutoff)),
          and(isNotNull(invites.revokedAt), lt(invites.revokedAt, cutoff)),
        ),
      )
      .returning({ id: invites.id });
    if (removed.length > 0) {
      await record(
        tx,
        { tenantId, userId: null, kind: "system", requestId: "job:retention.sweep" },
        {
          action: "retention.sweep",
          entityType: "tenant",
          entityId: tenantId,
          after: { invitesDeleted: removed.length },
        },
      );
    }
    return { invitesDeleted: removed.length };
  });
}

export async function runAuditChainVerify(tenantId: string) {
  return withTenant({ tenantId }, async (tx) => {
    const report = await verifyAuditChain(tx);
    if (!report.ok) {
      await record(
        tx,
        { tenantId, userId: null, kind: "system", requestId: "job:audit.chain-verify" },
        { action: "audit.chain_broken", entityType: "tenant", entityId: tenantId, after: report },
      );
    }
    return report;
  });
}
