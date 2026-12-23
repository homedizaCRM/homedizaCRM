import "server-only";
import { scanDuplicatesIfDue } from "@/server/domain/duplicates";
import { returnDueHandovers } from "@/server/domain/handover";
import { billingSweep } from "@/server/billing";
import { bookingNudges } from "@/server/domain/bookings";
import { collectionNudges } from "@/server/domain/collections";
import { loanNudges } from "@/server/domain/loans";
import { scoreSweep } from "@/server/domain/lead-scores";
import { sweepPaymentReminders } from "@/server/domain/payment-reminders";
import { sweepPossessionReminders } from "@/server/domain/possession";
import { runDueCampaigns } from "@/server/domain/campaigns";
import { staleNudges } from "@/server/domain/nudges";
import { leaseNudges } from "@/server/domain/leases";
import { mandateNudges } from "@/server/domain/mandates";
import { runDueWorkflows } from "@/server/domain/workflows";
import { sweepSla } from "@/server/domain/inbound";
import { expireHolds } from "@/server/domain/inventory";
import { sendDigests } from "@/server/domain/digest";
import { runAuditChainVerify, runRetentionSweep } from "./handlers";
import { jobs, tenantJobPayload } from "./boss";
import { QUEUES } from "./queues";

export type NightlyReport = {
  tenants: number;
  invitesDeleted: number;
  leadsPurged: number;
  slaBreached: number;
  holdsExpired: number;
  bookingNudges: number;
  staleNudges: number;
  leaseNudges: number;
  mandateNudges: number;
  workflowSteps: number;
  chainsBroken: number;
  billingRenewed: number;
  billingNotices: number;
  failures: number;
};

/** Every firm the server has scheduled jobs for (written at firm creation, never by a client). */
export async function scheduledTenantIds(): Promise<string[]> {
  const boss = await jobs();
  const tenantIds = new Set<string>();
  for (const queue of [QUEUES.retentionSweep, QUEUES.auditChainVerify]) {
    for (const s of await boss.getSchedules(queue)) {
      const parsed = tenantJobPayload.safeParse(s.data);
      if (parsed.success) tenantIds.add(parsed.data.tenantId);
    }
  }
  return [...tenantIds];
}

/** M32: the morning digest (and M34 leave cover ending) for every firm, for the Vercel Cron at 7:31 IST (02:01 UTC). */
export async function runDigests() {
  const report = { tenants: 0, looked: 0, sent: 0, handedBack: 0, failures: 0 };
  for (const tenantId of await scheduledTenantIds()) {
    report.tenants++;
    try {
      // M34: leave cover ends at 7 am IST, before the digest counts the day.
      const back = await returnDueHandovers(tenantId);
      // M35: the daily duplicate scan, so the list is fresh for the morning.
      await scanDuplicatesIfDue(tenantId);
      report.handedBack += back.returned;
      const r = await sendDigests(tenantId);
      report.looked += r.looked;
      report.sent += r.sent;
      report.failures += r.failed;
    } catch (e) {
      report.failures++;
      console.error("[digest] tenant failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return report;
}

/** M21: buyer payment reminders for every firm, for the daytime Vercel Cron (10 am IST). */
export async function runReminders() {
  const report = {
    tenants: 0,
    sent: 0,
    skipped: 0,
    campaignMessages: 0,
    possession: 0,
    failures: 0,
  };
  for (const tenantId of await scheduledTenantIds()) {
    report.tenants++;
    try {
      const r = await sweepPaymentReminders(tenantId);
      report.sent += r.sent;
      report.skipped += r.skipped;
      // M42: possession 30 and 7 days away.
      const p = await sweepPossessionReminders(tenantId);
      report.possession += p.staff + p.emailed;
      // M24: hosts without the worker send scheduled campaigns on this 10 am run.
      report.campaignMessages += (
        await runDueCampaigns(tenantId, new Date(), { budgetMs: 60_000 })
      ).sent;
    } catch (e) {
      report.failures++;
      console.error("[reminders] tenant failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return report;
}

/**
 * Run the nightly per-tenant jobs in one pass, for hosts without a long-running worker (Vercel Cron).
 * Tenant ids come from the pg-boss schedules written by the server when each firm was created,
 * never from the request. Each tenant runs in its own withTenant() transaction.
 */
export async function runNightly(): Promise<NightlyReport> {
  const report: NightlyReport = {
    tenants: 0,
    invitesDeleted: 0,
    leadsPurged: 0,
    slaBreached: 0,
    holdsExpired: 0,
    bookingNudges: 0,
    staleNudges: 0,
    leaseNudges: 0,
    mandateNudges: 0,
    workflowSteps: 0,
    chainsBroken: 0,
    billingRenewed: 0,
    billingNotices: 0,
    failures: 0,
  };

  for (const tenantId of await scheduledTenantIds()) {
    report.tenants++;
    try {
      const sweep = await runRetentionSweep(tenantId);
      report.invitesDeleted += sweep.invitesDeleted;
      report.leadsPurged += sweep.leadsPurged;
      report.slaBreached += (await sweepSla(tenantId)).breached;
      report.holdsExpired += (await expireHolds(tenantId)).expired;
      const n = await bookingNudges(tenantId);
      report.bookingNudges += n.payments + n.invoices;
      // M22: brokerage follow-up days that came round.
      report.bookingNudges += (await collectionNudges(tenantId)).followups;
      // M25: loan follow-up days that came round, and sanction letters running out.
      const loan = await loanNudges(tenantId);
      report.bookingNudges += loan.followups + loan.sanctions;
      // M27: lead scores (quiet leads cool down) and "went cold" bells.
      report.staleNudges += (await scoreSweep(tenantId)).cooled;
      const stale = await staleNudges(tenantId);
      report.staleNudges += stale.bookings + stale.visits;
      const lease = await leaseNudges(tenantId);
      report.leaseNudges += lease.renewals + lease.ended + lease.rent;
      const mandate = await mandateNudges(tenantId);
      report.mandateNudges += mandate.ending + mandate.ended;
      report.workflowSteps += (await runDueWorkflows(tenantId)).steps;
      if (!(await runAuditChainVerify(tenantId)).ok) report.chainsBroken++;
      const bill = await billingSweep(tenantId);
      report.billingRenewed += bill.renewed;
      report.billingNotices += bill.notices;
    } catch (e) {
      report.failures++;
      console.error("[nightly] tenant job failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return report;
}
