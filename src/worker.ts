/**
 * Background worker: `pnpm worker`. Connects as homediza_app, so RLS applies to every job.
 * Each job carries a server-written tenantId and runs inside withTenant().
 */
import { closePools } from "@/server/db/client";
import { createBoss, tenantJobPayload } from "@/server/jobs/boss";
import { runAuditChainVerify, runRetentionSweep } from "@/server/jobs/handlers";
import { importStatus, runImport } from "@/server/domain/imports";
import { leadImportPayload } from "@/server/jobs/lead-import";
import { QUEUES } from "@/server/jobs/queues";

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

console.log("[worker] listening on", Object.values(QUEUES).join(", "));

async function shutdown() {
  console.log("[worker] stopping");
  await boss.stop({ graceful: true, timeout: 20_000 });
  await closePools();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
