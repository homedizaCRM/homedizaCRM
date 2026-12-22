/**
 * M34 lead handover.
 *
 * `handovers`: one move of a member's open leads, with their open follow-ups and upcoming visits, to
 * other members, because they left the firm ("leaving", done) or for leave cover ("leave", active
 * until `return_at`, then handed back). `handover_moves`: which lead went to whom, so leave cover
 * can hand back exactly what it moved (and leaves alone leads reassigned since).
 */
import { sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { HandoverCounts, HandoverKind, HandoverSplit, HandoverStatus } from "@/lib/handover";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";
import { leads } from "./crm";

export const handovers = pgTable(
  "handovers",
  {
    id: pk(),
    tenantId: tenantId(),
    fromUserId: uuid().notNull(),
    kind: text().$type<HandoverKind>().notNull(),
    split: text().$type<HandoverSplit>().notNull(),
    status: text().$type<HandoverStatus>().notNull(),
    returnAt: timestamp({ withTimezone: true }),
    returnedAt: timestamp({ withTimezone: true }),
    counts: jsonb().$type<HandoverCounts>().notNull(),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("handovers_tenant_created_idx").on(t.tenantId, t.createdAt),
    index("handovers_due_idx").on(t.tenantId, t.status, t.returnAt),
    tenantIsolation(),
  ],
);

export const handoverMoves = pgTable(
  "handover_moves",
  {
    id: pk(),
    tenantId: tenantId(),
    handoverId: uuid()
      .notNull()
      .references(() => handovers.id, { onDelete: "cascade" }),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    toUserId: uuid().notNull(),
    /** The follow-ups and visits that moved with the lead, so only these go back. */
    taskIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    visitIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    returnedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("handover_moves_lead_uq").on(t.handoverId, t.leadId),
    index("handover_moves_lead_idx").on(t.tenantId, t.leadId),
    tenantIsolation(),
  ],
);
