import "server-only";
import { eq, sql } from "drizzle-orm";
import { encryptField, type FieldRef } from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import { waThreads } from "@/server/db/schema";
import { previewOf } from "@/lib/whatsapp-inbox";
import { uuidv7 } from "@/lib/uuid";

/** M29: the encrypted one-line preview of a chat's last message. */
export const THREAD_PREVIEW: FieldRef = { table: "wa_threads", column: "preview" };

/**
 * A buyer's message: open the chat (or reopen a done one), count it unread and start WhatsApp's
 * 24-hour reply window. Returns how many unread messages there were before, so the caller rings
 * the owner only for the first one.
 */
export async function touchThreadIn(
  tx: Tx,
  tenantId: string,
  leadId: string,
  at: Date,
  preview: string,
): Promise<{ unreadBefore: number; created: boolean }> {
  const [prev] = await tx
    .select({ unread: waThreads.unread })
    .from(waThreads)
    .where(eq(waThreads.leadId, leadId));
  const previewEnc = await encryptField(tx, tenantId, THREAD_PREVIEW, previewOf(preview));
  if (!prev) {
    await tx.insert(waThreads).values({
      id: uuidv7(),
      tenantId,
      leadId,
      lastMessageAt: at,
      lastDirection: "in",
      lastInboundAt: at,
      previewEnc,
      unread: 1,
    });
    return { unreadBefore: 0, created: true };
  }
  await tx
    .update(waThreads)
    .set({
      lastMessageAt: sql`greatest(${waThreads.lastMessageAt}, ${at.toISOString()}::timestamptz)`,
      lastDirection: "in",
      lastInboundAt: sql`greatest(coalesce(${waThreads.lastInboundAt}, ${at.toISOString()}::timestamptz), ${at.toISOString()}::timestamptz)`,
      previewEnc,
      unread: sql`${waThreads.unread} + 1`,
      doneAt: null,
      doneBy: null,
      updatedAt: new Date(),
    })
    .where(eq(waThreads.leadId, leadId));
  return { unreadBefore: prev.unread, created: false };
}

/**
 * The firm wrote (a reply or a template). Only a chat the buyer has started is touched: a template
 * to someone who never wrote back (or a campaign) does not create a chat. Replying counts as read.
 */
export async function touchThreadOut(
  tx: Tx,
  tenantId: string,
  leadId: string,
  preview: string,
  opts: { markRead: boolean },
) {
  const [prev] = await tx
    .select({ id: waThreads.id })
    .from(waThreads)
    .where(eq(waThreads.leadId, leadId));
  if (!prev) return;
  await tx
    .update(waThreads)
    .set({
      lastMessageAt: new Date(),
      lastDirection: "out",
      previewEnc: await encryptField(tx, tenantId, THREAD_PREVIEW, previewOf(preview)),
      ...(opts.markRead ? { unread: 0 } : {}),
      updatedAt: new Date(),
    })
    .where(eq(waThreads.id, prev.id));
}
