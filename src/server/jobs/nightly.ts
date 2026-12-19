import "server-only";
import { bookingNudges } from "@/server/domain/bookings";
import { sweepSla } from "@/server/domain/inbound";
import { expireHolds } from "@/server/domain/inventory";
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
  chainsBroken: number;
  failures: number;
};

/**
 * Run the nightly per-tenant jobs in one pass, for hosts without a long-running worker (Vercel Cron).
 * Tenant ids come from the pg-boss schedules written by the server when each firm was created,
 * never from the request. Each tenant runs in its own withTenant() transaction.
 */
export async function runNightly(): Promise<NightlyReport> {
  const boss = await jobs();
  const report: NightlyReport = {
    tenants: 0,
    invitesDeleted: 0,
    leadsPurged: 0,
    slaBreached: 0,
    holdsExpired: 0,
    bookingNudges: 0,
    chainsBroken: 0,
    failures: 0,
  };

  const tenantIds = new Set<string>();
  for (const queue of [QUEUES.retentionSweep, QUEUES.auditChainVerify]) {
    for (const s of await boss.getSchedules(queue)) {
      const parsed = tenantJobPayload.safeParse(s.data);
      if (parsed.success) tenantIds.add(parsed.data.tenantId);
    }
  }

  for (const tenantId of tenantIds) {
    report.tenants++;
    try {
      const sweep = await runRetentionSweep(tenantId);
      report.invitesDeleted += sweep.invitesDeleted;
      report.leadsPurged += sweep.leadsPurged;
      report.slaBreached += (await sweepSla(tenantId)).breached;
      report.holdsExpired += (await expireHolds(tenantId)).expired;
      const n = await bookingNudges(tenantId);
      report.bookingNudges += n.payments + n.invoices;
      if (!(await runAuditChainVerify(tenantId)).ok) report.chainsBroken++;
    } catch (e) {
      report.failures++;
      console.error("[nightly] tenant job failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return report;
}
