/**
 * Background worker: `pnpm worker`. Connects as homediza_app, so RLS applies to every job.
 * Each job carries a server-written tenantId and runs inside withTenant().
 */
import { billingSweep } from "@/server/billing";
import { closePools } from "@/server/db/client";
import { createBoss, scheduleTenantJobs, tenantJobPayload } from "@/server/jobs/boss";
import { processInbound, sweepSla } from "@/server/domain/inbound";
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
import { expireHolds } from "@/server/domain/inventory";
import { inboundPayload } from "@/server/jobs/inbound";
import { messagePayload, runMessage } from "@/server/jobs/messages";
import { runAuditChainVerify, runRetentionSweep } from "@/server/jobs/handlers";
import { importStatus, runImport } from "@/server/domain/imports";
import { leadImportPayload } from "@/server/jobs/lead-import";
import { QUEUES } from "@/server/jobs/queues";
import { digestDue, sendDigests } from "@/server/domain/digest";
import { returnDueHandovers } from "@/server/domain/handover";
import { scanDuplicatesIfDue } from "@/server/domain/duplicates";

const boss = createBoss({ worker: true });
boss.on("error", (e) =>
  console.error("[worker] pg-boss error:", e instanceof Error ? e.message : "unknown"),
);

await boss.start();

await boss.work(QUEUES.retentionSweep, async (batch) => {
  for (const job of batch) {
    const { tenantId } = tenantJobPayload.parse(job.data);
    const res = await runRetentionSweep(tenantId);
    console.log(`[worker] retention.sweep job=${job.id}`, res);
    // Daily billing pass rides on the same nightly schedule: trial start, renewals, reminders.
    const bill = await billingSweep(tenantId);
    console.log(`[worker] billing job=${job.id}`, bill);
  }
});

await boss.work(QUEUES.auditChainVerify, async (batch) => {
  for (const job of batch) {
    const { tenantId } = tenantJobPayload.parse(job.data);
    const res = await runAuditChainVerify(tenantId);
    console.log(`[worker] audit.chain-verify job=${job.id}`, res);
    if (!res.ok) throw new Error("audit chain verification failed");
  }
});

await boss.work(QUEUES.leadImport, async (batch) => {
  for (const job of batch) {
    const { tenantId, importId } = leadImportPayload.parse(job.data);
    const res = await runImport(tenantId, importId);
    console.log(`[worker] lead.import job=${job.id}`, { processed: res.processed });
    // Not claimed while still queued: the web request has not committed yet. Retry later.
    if (!res.claimed && (await importStatus(tenantId, importId)) === "queued")
      throw new Error("import not ready yet");
  }
});

await boss.work(QUEUES.inboundProcess, async (batch) => {
  for (const job of batch) {
    const { tenantId, inboundId } = inboundPayload.parse(job.data);
    const res = await processInbound(tenantId, inboundId);
    console.log(`[worker] inbound.process job=${job.id}`, { status: res.status });
  }
});

await boss.work(QUEUES.messageSend, async (batch) => {
  for (const job of batch) {
    const { tenantId, messageId } = messagePayload.parse(job.data);
    const res = await runMessage(tenantId, messageId);
    console.log(`[worker] message.send job=${job.id}`, { status: res.status });
    // Back in the queue after a retryable error: let pg-boss retry this job later.
    if (res.status === "queued") throw new Error("retry");
  }
});

await boss.work(QUEUES.slaSweep, async (batch) => {
  for (const job of batch) {
    const { tenantId } = tenantJobPayload.parse(job.data);
    const res = await sweepSla(tenantId);
    if (res.breached) console.log(`[worker] sla.sweep job=${job.id}`, res);
    const holds = await expireHolds(tenantId);
    if (holds.expired) console.log(`[worker] holds expired job=${job.id}`, holds);
    // Payment-due and overdue-invoice nudges dedupe themselves, so a 5-minute cadence is safe.
    const nudges = await bookingNudges(tenantId);
    if (nudges.payments || nudges.invoices)
      console.log(`[worker] booking nudges job=${job.id}`, nudges);
    const collections = await collectionNudges(tenantId);
    if (collections.followups)
      console.log(`[worker] collection follow-ups job=${job.id}`, collections);
    const loans = await loanNudges(tenantId);
    if (loans.followups || loans.sanctions)
      console.log(`[worker] loan follow-ups job=${job.id}`, loans);
    const scores = await scoreSweep(tenantId);
    if (scores.changed || scores.cooled) console.log(`[worker] lead scores job=${job.id}`, scores);
    const stale = await staleNudges(tenantId);
    if (stale.bookings || stale.visits) console.log(`[worker] stale nudges job=${job.id}`, stale);
    const lease = await leaseNudges(tenantId);
    if (lease.renewals || lease.ended || lease.rent)
      console.log(`[worker] lease nudges job=${job.id}`, lease);
    const mandate = await mandateNudges(tenantId);
    if (mandate.ending || mandate.ended)
      console.log(`[worker] mandate nudges job=${job.id}`, mandate);
    // M21: buyer payment reminders (once per instalment a day, 9 am to 8 pm IST).
    const reminders = await sweepPaymentReminders(tenantId);
    if (reminders.sent || reminders.skipped)
      console.log(`[worker] payment reminders job=${job.id}`, reminders);
    // M42: possession 30 and 7 days away (agent notification, buyer email; once per date).
    const poss = await sweepPossessionReminders(tenantId);
    if (poss.staff || poss.emailed)
      console.log(`[worker] possession reminders job=${job.id}`, poss);
    // M24: scheduled campaigns whose day has come (10 am IST), and any still sending.
    const camp = await runDueCampaigns(tenantId);
    if (camp.sent) console.log(`[worker] campaigns job=${job.id}`, camp);
    const flows = await runDueWorkflows(tenantId);
    if (flows.runs) console.log(`[worker] workflows job=${job.id}`, flows);
    // M34: leave cover whose return day has come hands the leads back.
    const back = await returnDueHandovers(tenantId);
    if (back.handovers) console.log(`[worker] handovers returned job=${job.id}`, back);
    // M35: the daily duplicate scan (at most once every 20 hours).
    const dups = await scanDuplicatesIfDue(tenantId);
    if (dups?.added) console.log(`[worker] duplicates job=${job.id}`, dups);
    // M32: the morning digest (7:30 to 11 am IST; each member once a day).
    if (digestDue(new Date())) {
      const digest = await sendDigests(tenantId);
      if (digest.looked) console.log(`[worker] morning digest job=${job.id}`, digest);
    }
  }
});

// Firms created before a schedule existed get it now (schedules are keyed by tenant; idempotent).
for (const s of await boss.getSchedules(QUEUES.retentionSweep)) {
  const parsed = tenantJobPayload.safeParse(s.data);
  if (parsed.success) await scheduleTenantJobs(parsed.data.tenantId);
}

console.log("[worker] listening on", Object.values(QUEUES).join(", "));

async function shutdown() {
  console.log("[worker] stopping");
  await boss.stop({ graceful: true, timeout: 20_000 });
  await closePools();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
