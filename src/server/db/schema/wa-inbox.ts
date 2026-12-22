/**
 * M29 WhatsApp inbox. One `wa_threads` row per lead the buyer has written to on WhatsApp; the
 * messages themselves live in `messages` (direction "in" or "out"). The chat's owner is the lead's
 * owner, so lead scope decides who sees it. The last-message preview is PII-like and is stored only
 * encrypted; the retention job and erasure clear it with the message text.
 */
import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { MessageDirection } from "@/lib/whatsapp-inbox";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { leads } from "./crm";

export const waThreads = pgTable(
  "wa_threads",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    lastMessageAt: timestamp({ withTimezone: true }).notNull(),
    lastDirection: text().$type<MessageDirection>().notNull(),
    /** The buyer's last message: free replies are allowed for 24 hours after it. */
    lastInboundAt: timestamp({ withTimezone: true }),
    /** Encrypted one-line preview of the last message (null after retention or erasure). */
    previewEnc: text(),
    /** Buyer messages nobody has opened yet. */
    unread: integer().notNull().default(0),
    /** Marked done (out of the open list) until the buyer writes again. */
    doneAt: timestamp({ withTimezone: true }),
    doneBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("wa_threads_lead_uq").on(t.tenantId, t.leadId),
    index("wa_threads_recent_idx").on(t.tenantId, t.lastMessageAt),
    tenantIsolation(),
  ],
);
