/**
 * M44 telecaller calling queue.
 *
 * `call_queue_skips`: a lead a caller set aside ("later today", "tomorrow"); it stays out of that
 * caller's queue until `until`. One row per lead and caller, replaced on each skip. No contact
 * details. The queue's retry rules (gap between unanswered tries, how many tries, when a quiet lead
 * comes back) live on `tenant_settings`.
 */
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";
import { leads } from "./crm";

export const callQueueSkips = pgTable(
  "call_queue_skips",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    userId: uuid().notNull(),
    until: timestamp({ withTimezone: true }).notNull(),
    /** "later" (a few hours) or "tomorrow". */
    reason: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("call_queue_skips_uq").on(t.tenantId, t.leadId, t.userId),
    index("call_queue_skips_user_idx").on(t.tenantId, t.userId, t.until),
    tenantIsolation(),
  ],
);
