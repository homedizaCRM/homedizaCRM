import "server-only";
import { after } from "next/server";
import { z } from "zod";
import { processInbound } from "@/server/domain/inbound";
import { jobs } from "./boss";
import { QUEUES } from "./queues";

/** Job payload. Both ids are written by the server after the source token was verified. */
export const inboundPayload = z.object({ tenantId: z.uuid(), inboundId: z.uuid() });

/**
 * Process an inbound lead: queued for the worker and also run right after the response on hosts
 * without one (Vercel). processInbound claims the row first, so it never runs twice.
 */
export async function scheduleInbound(tenantId: string, inboundId: string) {
  const payload = inboundPayload.parse({ tenantId, inboundId });
  try {
    const boss = await jobs();
    await boss.send(QUEUES.inboundProcess, payload, {
      singletonKey: inboundId,
      startAfter: 5,
      retryLimit: 3,
      retryDelay: 30,
    });
  } catch (e) {
    console.error("[inbound] enqueue failed", e instanceof Error ? e.name : "unknown");
  }
  try {
    after(() => processInbound(payload.tenantId, payload.inboundId).then(() => undefined));
  } catch {
    // Outside a request (tests, scripts): the worker or the caller runs it.
  }
}
