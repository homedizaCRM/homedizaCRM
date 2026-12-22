/**
 * M36 win-back.
 *
 * `winbacks`: what someone decided about a lost lead that came back on the "Worth another try"
 * list: reopened, WhatsApp check-in (quiet for 30 days), snoozed until a date, or dropped. Each row
 * belongs to one loss (`lost_at` = the lead's `closed_at`), so a lead lost again starts afresh.
 */
import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { WinbackDecision } from "@/lib/winback";
import { pk, tenantId, tenantIsolation } from "./_helpers";
import { leads } from "./crm";

export const winbacks = pgTable(
  "winbacks",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    lostAt: timestamp({ withTimezone: true }).notNull(),
    decision: text().$type<WinbackDecision>().notNull(),
    quietUntil: timestamp({ withTimezone: true }),
    decidedBy: uuid().notNull(),
    decidedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("winbacks_lead_idx").on(t.tenantId, t.leadId, t.lostAt),
    index("winbacks_decided_idx").on(t.tenantId, t.decision, t.decidedAt),
    tenantIsolation(),
  ],
);
