import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { memberships, notifications } from "@/server/db/schema";
import { decryptOptional } from "@/server/crypto";
import { MEMBER_EMAIL } from "./tenancy";
import { env } from "@/server/env";
import { sendEmail } from "@/server/notify";
import type { NotificationKind } from "@/lib/lead-options";
import { uuidv7 } from "@/lib/uuid";

export type PendingEmail = { to: string; subject: string; text: string };

/** In-app notifications. Data holds no PII; the bell joins lead names under the reader's scope. */
export async function notify(
  tx: Tx,
  tenantId: string,
  userIds: (string | null | undefined)[],
  kind: NotificationKind,
  leadId: string | null,
  data: Record<string, string | number | null> = {},
) {
  const ids = [...new Set(userIds.filter((u): u is string => !!u))];
  if (!ids.length) return;
  await tx
    .insert(notifications)
    .values(ids.map((userId) => ({ id: uuidv7(), tenantId, userId, kind, leadId, data })));
}

/**
 * Emails for members, built inside the transaction (the address is decrypted with the tenant key)
 * and sent after it commits. The text names no buyer and holds no phone or email: only a link.
 */
export async function emailsFor(
  tx: Tx,
  tenantId: string,
  userIds: string[],
  subject: string,
  body: (link: string) => string,
  path: string,
): Promise<PendingEmail[]> {
  if (!userIds.length) return [];
  const rows = await tx
    .select({ userId: memberships.userId, emailEnc: memberships.emailEnc })
    .from(memberships)
    .where(and(inArray(memberships.userId, userIds), eq(memberships.status, "active")));
  const link = new URL(path, env().APP_URL).toString();
  const out: PendingEmail[] = [];
  for (const r of rows) {
    const to = await decryptOptional(tx, tenantId, MEMBER_EMAIL, r.emailEnc);
    if (to) out.push({ to, subject, text: body(link) });
  }
  return out;
}

export async function sendAll(mails: PendingEmail[]) {
  for (const m of mails) {
    try {
      await sendEmail(m);
    } catch (e) {
      console.error("[notify] email failed", e instanceof Error ? e.name : "unknown");
    }
  }
}
