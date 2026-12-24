import "server-only";
import { pruneSharing } from "@/server/domain/sharing";
import { pruneBuyerPortal } from "@/server/domain/buyer-portal";
import { prunePaymentReminders } from "@/server/domain/payment-reminders";
import { pruneDigests } from "@/server/domain/digest";
import { pruneInvoiceFollowups } from "@/server/domain/collections";
import { pruneCampaignRecipients } from "@/server/domain/campaigns";
import { prunePriceNews } from "@/server/domain/price-news";
import { pruneQuotes } from "@/server/domain/quotes";
import { pruneExpenses } from "@/server/domain/finance";
import { pruneWorkflowRuns } from "@/server/domain/workflows";
import { and, eq, inArray, isNotNull, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import { record } from "@/server/audit";
import { verifyAuditChain } from "@/server/audit/verify";
import { withTenant } from "@/server/db/client";
import {
  inboundLeads,
  notifications,
  calls,
  messages,
  waThreads,
  siteVisits,
  attachments,
  contacts,
  DEFAULT_RETENTION,
  invites,
  leadImportRows,
  leadImports,
  bookings,
  leads,
  leases,
  invoices,
  shareLinks,
  dataRequests,
  tenantSettings,
  units,
  resaleDeals,
  resaleOffers,
} from "@/server/db/schema";
import { deleteObject } from "@/server/storage";
import { DATA_REQUEST_KEEP_MONTHS } from "@/lib/data-requests";
import { PICKUP_RETENTION_DAYS } from "@/lib/followup-options";
import { istDateKey } from "@/lib/format";

/** Days after an invite expires, is accepted or revoked before its encrypted email is deleted. */
export const INVITE_RETENTION_DAYS = 30;
/** Days a deleted or merged-away lead is kept (for undo and support) before it is purged. */
export const DELETED_LEAD_DAYS = 30;
/** Days the raw (encrypted) rows of a spreadsheet import are kept. */
export const IMPORT_ROWS_DAYS = 30;

/** Days in-app notifications are kept. */
export const NOTIFICATION_DAYS = 90;
export const SHARE_LINK_DAYS = 90;
export const WORKFLOW_RUN_DAYS = 90;

export type SweepResult = {
  invitesDeleted: number;
  leadsPurged: number;
  leasesDeleted: number;
  resaleOffersDeleted: number;
  resaleDealsDeleted: number;
  dataRequestsDeleted: number;
  contactsPurged: number;
  importRowsDeleted: number;
  filesDeleted: number;
  inboundDeleted: number;
  notificationsDeleted: number;
  messageTextCleared: number;
  callNotesCleared: number;
  pickupAddressesCleared: number;
  visitCommentsCleared: number;
  shareLinksDeleted: number;
  workflowRunsDeleted: number;
  holdRequestsDeleted: number;
  liveLinksDeleted: number;
  buyerLinksDeleted: number;
  buyerSessionsDeleted: number;
  paymentRemindersDeleted: number;
  invoiceFollowupsDeleted: number;
  campaignRecipientsDeleted: number;
  quotesDeleted: number;
  expensesDeleted: number;
};

/**
 * Per-tenant retention sweep, using tenant_settings.retention. Covers every table holding personal
 * data: invites, leads (deleted, merged or long closed) with their notes, timeline and files,
 * contacts left without leads (and their consents), and raw import rows. M3 adds raw inbound
 * payloads; M4 message text, call notes and pickup addresses (tasks, visits, messages and calls
 * also go with their lead).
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

    // Leases (M11) over for longer than the firm keeps closed leads; active ones stay.
    const oldLeases = await tx
      .delete(leases)
      .where(
        and(
          ne(leases.status, "active"),
          sql`coalesce(${leases.endedOn}, ${leases.endOn}) < ${istDateKey(closedCutoff)}`,
          // A lease billed on a GST invoice stays with the invoice (statutory record).
          notExists(
            tx
              .select({ one: sql`1` })
              .from(invoices)
              .where(eq(invoices.leaseId, leases.id)),
          ),
        ),
      )
      .returning({ id: leases.id });

    // Resale (M46): offers closed, and deals cancelled or registered, longer ago than the firm keeps
    // closed leads; a deal billed on a GST invoice stays with the invoice.
    const cut = istDateKey(closedCutoff);
    const oldOffers = await tx
      .delete(resaleOffers)
      .where(
        and(
          inArray(resaleOffers.status, ["declined", "withdrawn"]),
          sql`coalesce(${resaleOffers.decidedOn}, ${resaleOffers.offeredOn}) < ${cut}`,
        ),
      )
      .returning({ id: resaleOffers.id });
    const oldDeals = await tx
      .delete(resaleDeals)
      .where(
        and(
          inArray(resaleDeals.status, ["cancelled", "registered"]),
          sql`coalesce(${resaleDeals.cancelledOn}, ${resaleDeals.registrationOn}, ${resaleDeals.tokenOn}) < ${cut}`,
          notExists(
            tx
              .select({ one: sql`1` })
              .from(invoices)
              .where(eq(invoices.resaleDealId, resaleDeals.id)),
          ),
        ),
      )
      .returning({ id: resaleDeals.id });

    // Leads: deleted/merged more than 30 days ago, or closed (won/lost) longer than the firm keeps them.
    const purge = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          or(
            lt(leads.deletedAt, days(DELETED_LEAD_DAYS)),
            and(isNotNull(leads.closedAt), lt(leads.closedAt, closedCutoff)),
          ),
          // A lead with a booking backs GST invoices and receipts, which the firm must keep for the
          // statutory period; it is anonymised through a data request instead (ADR 0013).
          notExists(
            tx
              .select({ one: sql`1` })
              .from(bookings)
              .where(eq(bookings.leadId, leads.id)),
          ),
          // A tenant's lead stays while a lease that is still kept refers to it.
          notExists(
            tx
              .select({ one: sql`1` })
              .from(leases)
              .where(eq(leases.leadId, leads.id)),
          ),
          // So does a buyer's lead while a resale deal that is still kept refers to it (M46).
          notExists(
            tx
              .select({ one: sql`1` })
              .from(resaleDeals)
              .where(eq(resaleDeals.leadId, leads.id)),
          ),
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

    // Contacts left with no lead at all (consents cascade). A property owner (M11) stays while they
    // have a listing, and for as long as the firm keeps closed leads after their last change.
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
          or(
            isNull(contacts.ownerSince),
            and(
              lt(contacts.updatedAt, closedCutoff),
              notExists(
                tx
                  .select({ one: sql`1` })
                  .from(units)
                  .where(eq(units.ownerId, contacts.id)),
              ),
              notExists(
                tx
                  .select({ one: sql`1` })
                  .from(leases)
                  .where(eq(leases.ownerId, contacts.id)),
              ),
              notExists(
                tx
                  .select({ one: sql`1` })
                  .from(resaleDeals)
                  .where(eq(resaleDeals.ownerId, contacts.id)),
              ),
            ),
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

    // Raw inbound payloads (encrypted): kept as long as the firm's setting says.
    const inboundCutoff = new Date(now);
    inboundCutoff.setMonth(
      inboundCutoff.getMonth() -
        (settings?.retention.rawInboundPayloadMonths ?? DEFAULT_RETENTION.rawInboundPayloadMonths),
    );
    const inbound = await tx
      .delete(inboundLeads)
      .where(lt(inboundLeads.receivedAt, inboundCutoff))
      .returning({ id: inboundLeads.id });
    // Message text and parameters (names, times) go with raw payloads; the status row stays.
    const msgText = await tx
      .update(messages)
      .set({ bodyEnc: null, paramsEnc: null })
      .where(and(lt(messages.createdAt, inboundCutoff), isNotNull(messages.bodyEnc)))
      .returning({ id: messages.id });
    // M29: a quiet chat's preview goes with its message text.
    await tx
      .update(waThreads)
      .set({ previewEnc: null })
      .where(and(lt(waThreads.lastMessageAt, inboundCutoff), isNotNull(waThreads.previewEnc)));
    // Call notes and recordings, by the firm's call-recording setting.
    const callCutoff = new Date(now);
    callCutoff.setMonth(
      callCutoff.getMonth() -
        (settings?.retention.callRecordingsMonths ?? DEFAULT_RETENTION.callRecordingsMonths),
    );
    const callNotes = await tx
      .update(calls)
      .set({ note: null, recordingKey: null })
      .where(
        and(
          lt(calls.startedAt, callCutoff),
          or(isNotNull(calls.note), isNotNull(calls.recordingKey)),
        ),
      )
      .returning({ id: calls.id });
    // Pickup addresses are needed only around the visit.
    const pickups = await tx
      .update(siteVisits)
      .set({ pickupAddressEnc: null })
      .where(
        and(
          isNotNull(siteVisits.pickupAddressEnc),
          lt(siteVisits.scheduledAt, days(PICKUP_RETENTION_DAYS)),
        ),
      )
      .returning({ id: siteVisits.id });
    // M31: buyers' visit comments follow the call-notes setting; old rating links go.
    const ratings = await tx
      .update(siteVisits)
      .set({ buyerComment: null })
      .where(and(isNotNull(siteVisits.buyerComment), lt(siteVisits.scheduledAt, callCutoff)))
      .returning({ id: siteVisits.id });
    await tx
      .update(siteVisits)
      .set({ ratingTokenHash: null, ratingTokenEnc: null })
      .where(and(isNotNull(siteVisits.ratingTokenEnc), lt(siteVisits.ratingExpiresAt, days(30))));
    const oldNotes = await tx
      .delete(notifications)
      .where(lt(notifications.createdAt, days(NOTIFICATION_DAYS)))
      .returning({ id: notifications.id });
    // Share links: 90 days after they stop working (they name a lead and carry the agent's note).
    const shares = await tx
      .delete(shareLinks)
      .where(
        or(
          lt(shareLinks.expiresAt, days(SHARE_LINK_DAYS)),
          lt(shareLinks.revokedAt, days(SHARE_LINK_DAYS)),
        ),
      )
      .returning({ id: shareLinks.id });

    // M16: finished workflow runs (lead id and step outcomes) are kept as history for 90 days.
    const oldRuns = await pruneWorkflowRuns(tx, days(WORKFLOW_RUN_DAYS));

    // M18: answered partner hold requests (a partner staff name) after 180 days; ended links later.
    const sharing = await pruneSharing(tx, now);

    // M20: buyer page codes and sessions after a day; switched-off links after a year.
    const buyer = await pruneBuyerPortal(tx, now);
    // M21: reminder history (ids and dates) after two years.
    const reminders = await prunePaymentReminders(tx, now);
    // M32: digest rows (counts only) after 90 days.
    await pruneDigests(tx, now);
    const followupsGone = await pruneInvoiceFollowups(tx, now);
    // M24: who a campaign went to, two years after it finished.
    const campaignGone = await pruneCampaignRecipients(tx, now);
    // M37: who got a price alert (ids only), two years on.
    await prunePriceNews(tx, now);
    // M26: quotes that never became a booking, two years after they expired.
    const quotesGone = await pruneQuotes(tx, now);
    // M47: expenses older than the eight years books of account are kept.
    const expensesGone = await pruneExpenses(tx, istDateKey(now));

    // Closed DPDP requests are the firm's record for three years, then go.
    const requestCutoff = new Date(now);
    requestCutoff.setMonth(requestCutoff.getMonth() - DATA_REQUEST_KEEP_MONTHS);
    const oldRequests = await tx
      .delete(dataRequests)
      .where(and(isNotNull(dataRequests.resolvedAt), lt(dataRequests.resolvedAt, requestCutoff)))
      .returning({ id: dataRequests.id });

    const r: SweepResult = {
      dataRequestsDeleted: oldRequests.length,
      invitesDeleted: removed.length,
      leadsPurged: ids.length,
      leasesDeleted: oldLeases.length,
      resaleOffersDeleted: oldOffers.length,
      resaleDealsDeleted: oldDeals.length,
      contactsPurged: orphans.length,
      importRowsDeleted: rows.length,
      filesDeleted,
      inboundDeleted: inbound.length,
      notificationsDeleted: oldNotes.length,
      messageTextCleared: msgText.length,
      callNotesCleared: callNotes.length,
      pickupAddressesCleared: pickups.length,
      visitCommentsCleared: ratings.length,
      shareLinksDeleted: shares.length,
      workflowRunsDeleted: oldRuns.length,
      holdRequestsDeleted: sharing.requests,
      liveLinksDeleted: sharing.links,
      buyerLinksDeleted: buyer.links,
      buyerSessionsDeleted: buyer.sessions + buyer.codes,
      paymentRemindersDeleted: reminders,
      invoiceFollowupsDeleted: followupsGone,
      campaignRecipientsDeleted: campaignGone,
      quotesDeleted: quotesGone,
      expensesDeleted: expensesGone,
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
