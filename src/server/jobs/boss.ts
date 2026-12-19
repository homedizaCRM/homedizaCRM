import "server-only";
import { PgBoss } from "pg-boss";
import { z } from "zod";
import { env } from "@/server/env";
import { pgConnection } from "@/lib/pg-connection";
import { JOB_SCHEMA, QUEUES } from "./queues";

/**
 * pg-boss connected as homediza_app. It never runs DDL: the schema and queues are created by
 * `pnpm db:migrate` as the owner.
 */
export function createBoss(opts: { worker: boolean }) {
  return new PgBoss({
    ...pgConnection(env().DATABASE_URL, env().DATABASE_CA_CERT),
    max: 2,
    schema: JOB_SCHEMA,
    migrate: false,
    createSchema: false,
    supervise: opts.worker,
    schedule: opts.worker,
    application_name: opts.worker ? "homediza-worker" : "homediza-app-jobs",
  });
}

const g = globalThis as unknown as { __hdzBoss?: Promise<PgBoss> };

/** A started sender for use inside the web app. */
export function jobs(): Promise<PgBoss> {
  g.__hdzBoss ??= (async () => {
    const boss = createBoss({ worker: false });
    boss.on("error", (e) => console.error("pg-boss", e instanceof Error ? e.message : "error"));
    await boss.start();
    return boss;
  })();
  return g.__hdzBoss;
}

export async function stopJobs() {
  const b = g.__hdzBoss;
  delete g.__hdzBoss;
  if (b) await (await b).stop({ graceful: false });
}

/** Payload of every per-tenant job. The tenant id is written by the server, never by a client. */
export const tenantJobPayload = z.object({ tenantId: z.uuid() });
export type TenantJobPayload = z.infer<typeof tenantJobPayload>;

/** Nightly per-tenant schedules (IST). Keyed by tenant so each firm has its own row. */
export const TENANT_SCHEDULES = [
  { queue: QUEUES.retentionSweep, cron: "17 2 * * *" },
  { queue: QUEUES.auditChainVerify, cron: "41 3 * * *" },
  { queue: QUEUES.slaSweep, cron: "*/5 * * * *" },
] as const;

export async function scheduleTenantJobs(tenantId: string) {
  const payload = tenantJobPayload.parse({ tenantId });
  const boss = await jobs();
  for (const s of TENANT_SCHEDULES) {
    await boss.schedule(s.queue, s.cron, payload, { key: tenantId, tz: "Asia/Kolkata" });
  }
}
