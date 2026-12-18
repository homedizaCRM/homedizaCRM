import "server-only";
import { and, eq, inArray, isNotNull, lt, notExists, or, sql } from "drizzle-orm";
import { record } from "@/server/audit";
import { verifyAuditChain } from "@/server/audit/verify";
import { withTenant } from "@/server/db/client";
import {
  attachments,
  contacts,
  DEFAULT_RETENTION,
  invites,
  leadImportRows,
  leadImports,
  leads,
  tenantSettings,
} from "@/server/db/schema";
import { deleteObject } from "@/server/storage";

/** Days after an invite expires, is accepted or revoked before its encrypted email is deleted. */
export const INVITE_RETENTION_DAYS = 30;
/** Days a deleted or merged-away lead is kept (for undo and support) before it is purged. */
export const DELETED_LEAD_DAYS = 30;
/** Days the raw (encrypted) rows of a spreadsheet import are kept. */
export const IMPORT_ROWS_DAYS = 30;

export type SweepResult = {
  invitesDeleted: number;
  leadsPurged: number;
  contactsPurged: number;
  importRowsDeleted: number;
  filesDeleted: number;
};

/**
 * Per-tenant retention sweep, using tenant_settings.retention. Covers every table holding personal
 * data: invites, leads (deleted, merged or long closed) with their notes, timeline and files,
 * contacts left without leads (and their consents), and raw import rows. M3+ add inbound payloads
 * and recordings here.
 * The audit log is append-only and is never swept.
 */
export async function runRetentionSweep(tenantId: string, now = new Date()): Promise<SweepResult> {
  const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
  const cutoff = days(INVITE_RETENTION_DAYS);
  const objects: string[] = [];
  const result = await withTenant({ tenantId }, async (tx) => {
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

    const settings = (
      await tx.select({ retention: tenantSettings.retention }).from(tenantSettings).limit(1)
    )[0];
    const months = settings?.retention.closedLeadsMonths ?? DEFAULT_RETENTION.closedLeadsMonths;
    const closedCutoff = new Date(now);
    closedCutoff.setMonth(closedCutoff.getMonth() - months);

    // Leads: deleted/merged more than 30 days ago, or closed (won/lost) longer than the firm keeps them.
    const purge = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(
        or(
          lt(leads.deletedAt, days(DELETED_LEAD_DAYS)),
          and(isNotNull(leads.closedAt), lt(leads.closedAt, closedCutoff)),
        ),
      );
    const ids = purge.map((p) => p.id);
    let filesDeleted = 0;
    if (ids.length) {
      const files = await tx
        .delete(attachments)
        .where(and(eq(attachments.entityType, "lead"), inArray(attachments.entityId, ids)))
        .returning({ key: attachments.storageKey, deletedAt: attachments.deletedAt });
      for (const f of files) if (!f.deletedAt) objects.push(f.key);
      filesDeleted = files.length;
      // notes, activities and lead_projects go with the lead (ON DELETE CASCADE)
      await tx.delete(leads).where(inArray(leads.id, ids));
    }
    // Attachments removed by users: the bytes went at once; drop the rows after 30 days.
    filesDeleted += (
      await tx
        .delete(attachments)
        .where(lt(attachments.deletedAt, days(DELETED_LEAD_DAYS)))
        .returning({ id: attachments.id })
    ).length;

    // Contacts left with no lead at all (consents cascade).
    const orphans = await tx
      .delete(contacts)
      .where(
        and(
          lt(contacts.createdAt, days(1)),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(leads)
              .where(eq(leads.contactId, contacts.id)),
          ),
        ),
      )
      .returning({ id: contacts.id });

    // Raw import rows (encrypted spreadsheet cells).
    const oldImports = tx
      .select({ id: leadImports.id })
      .from(leadImports)
      .where(lt(leadImports.createdAt, days(IMPORT_ROWS_DAYS)));
    const rows = await tx
      .delete(leadImportRows)
      .where(inArray(leadImportRows.importId, oldImports))
      .returning({ id: leadImportRows.id });

    const r: SweepResult = {
      invitesDeleted: removed.length,
      leadsPurged: ids.length,
      contactsPurged: orphans.length,
      importRowsDeleted: rows.length,
      filesDeleted,
    };
    if (Object.values(r).some((n) => n > 0)) {
      await record(
        tx,
        { tenantId, userId: null, kind: "system", requestId: "job:retention.sweep" },
        { action: "retention.sweep", entityType: "tenant", entityId: tenantId, after: r },
      );
    }
    return r;
  });
  // Storage deletes after the database commit, best effort (a failure leaves an orphan, never data).
  for (const key of objects) await deleteObject(tenantId, key).catch(() => undefined);
  return result;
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
