/**
 * M33 calendar sync.
 *
 * `calendar_feeds`: one live private calendar link per member. The token is `<tenantId>.<secret>`;
 * a blind index finds it and an encrypted copy lets the member copy the link again. Revoking it
 * (switch off or reset) stops the old link at once.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { CalendarDetails } from "@/lib/calendar";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";

export const calendarFeeds = pgTable(
  "calendar_feeds",
  {
    id: pk(),
    tenantId: tenantId(),
    userId: uuid().notNull(),
    tokenHash: text().notNull(),
    tokenEnc: text().notNull(),
    includeTasks: boolean().notNull().default(true),
    details: text().$type<CalendarDetails>().notNull().default("private"),
    fetchCount: integer().notNull().default(0),
    lastFetchedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("calendar_feeds_token_uq").on(t.tenantId, t.tokenHash),
    uniqueIndex("calendar_feeds_live_user_uq")
      .on(t.tenantId, t.userId)
      .where(sql`revoked_at IS NULL`),
    index("calendar_feeds_user_idx").on(t.tenantId, t.userId),
    tenantIsolation(),
  ],
);
