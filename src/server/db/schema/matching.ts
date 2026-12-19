/**
 * M6 matching. Matches are computed on demand (no table). A share link is an expiring public page
 * with a handful of units picked for one lead. The URL carries `<tenantId>.<secret>`; only a blind
 * index of it is stored, so a database leak does not reveal working links.
 */
import { sql } from "drizzle-orm";
import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";

export const shareLinks = pgTable(
  "share_links",
  {
    id: pk(),
    tenantId: tenantId(),
    leadId: uuid().notNull(),
    unitIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** A short line from the agent, shown on the page. No buyer details. */
    note: text(),
    tokenHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    viewCount: integer().notNull().default(0),
    lastViewedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("share_links_token_idx").on(t.tenantId, t.tokenHash),
    index("share_links_lead_idx").on(t.tenantId, t.leadId),
    tenantIsolation(),
  ],
);
