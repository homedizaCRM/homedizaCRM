import "server-only";
import { after } from "next/server";
import { z } from "zod";
import { runImport } from "@/server/domain/imports";
import { jobs } from "./boss";
import { QUEUES } from "./queues";

/** Job payload. tenantId and importId are written by the server, never taken from a client. */
export const leadImportPayload = z.object({ tenantId: z.uuid(), importId: z.uuid() });

/**
 * Queue a lead import. The worker (`pnpm worker`) picks it up; on hosts without a worker (Vercel)
 * it also runs right after the response. runImport claims the import first, so it never runs twice.
 */
export async function scheduleImport(tenantId: string, importId: string) {
  const payload = leadImportPayload.parse({ tenantId, importId });
  try {
    const boss = await jobs();
    await boss.send(QUEUES.leadImport, payload, {
      singletonKey: importId,
      // Give the action's transaction time to commit before the worker looks.
      startAfter: 5,
      retryLimit: 3,
      retryDelay: 30,
    });
  } catch (e) {
    console.error("[lead.import] enqueue failed", e instanceof Error ? e.message : "unknown");
  }
  try {
    after(() => runImport(payload.tenantId, payload.importId).then(() => undefined));
  } catch {
    // Outside a request (tests, scripts): the worker or the caller runs it.
  }
}
