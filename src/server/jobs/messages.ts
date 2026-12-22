import "server-only";
import { after } from "next/server";
import { z } from "zod";
import { applyWaStatuses, processMessage } from "@/server/domain/followups";
import { jobs } from "./boss";
import { QUEUES } from "./queues";

/** Job payload. Both ids are written by the server; the phone is read inside the job. */
export const messagePayload = z.object({ tenantId: z.uuid(), messageId: z.uuid() });

/** Send now and on the worker; one runner wins the claim. Retries go back through the queue. */
export async function runMessage(tenantId: string, messageId: string) {
  const res = await processMessage(tenantId, messageId);
  // The fake sender (development, tests, demo) also reports delivery, like a real phone would.
  if (res.status === "sent" && res.providerMessageId.startsWith("wamid.FAKE"))
    await applyWaStatuses(tenantId, [
      {
        providerMessageId: res.providerMessageId,
        status: "delivered",
        at: new Date(),
        error: null,
      },
    ]);
  return res;
}

/** Queue only (the worker sends it, or retries it after the caller's own try). */
export async function enqueueMessage(tenantId: string, messageId: string) {
  const payload = messagePayload.parse({ tenantId, messageId });
  try {
    const boss = await jobs();
    await boss.send(QUEUES.messageSend, payload, {
      singletonKey: messageId,
      startAfter: 60,
      retryLimit: 3,
      retryDelay: 60,
    });
  } catch (e) {
    console.error("[messages] enqueue failed", e instanceof Error ? e.name : "unknown");
  }
}

export async function scheduleMessage(tenantId: string, messageId: string) {
  const payload = messagePayload.parse({ tenantId, messageId });
  try {
    const boss = await jobs();
    await boss.send(QUEUES.messageSend, payload, {
      singletonKey: messageId,
      startAfter: 10,
      retryLimit: 3,
      retryDelay: 60,
    });
  } catch (e) {
    console.error("[messages] enqueue failed", e instanceof Error ? e.name : "unknown");
  }
  try {
    after(() => runMessage(payload.tenantId, payload.messageId).then(() => undefined));
  } catch {
    // Outside a request (tests, scripts): the worker or the caller runs it.
  }
}
