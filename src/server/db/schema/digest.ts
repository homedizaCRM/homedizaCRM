/**
 * M32 morning digest.
 *
 * `daily_digests`: one row per member per IST day, written when the morning run looks at them, so
 * a rerun never sends twice. It holds only counts (no names, no contact details) and whether an
 * email went out. Rows go after 90 days with the retention sweep.
 */
import { sql } from "drizzle-orm";
import {
  date,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { DigestCounts, DigestStatus } from "@/lib/digest";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";

export const dailyDigests = pgTable(
  "daily_digests",
  {
    id: pk(),
    tenantId: tenantId(),
    userId: uuid().notNull(),
    /** The IST day the digest is for (YYYY-MM-DD). */
    day: date().notNull(),
    status: text().$type<DigestStatus>().notNull(),
    counts: jsonb()
      .$type<DigestCounts>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    sentAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("daily_digests_user_day_uq").on(t.tenantId, t.userId, t.day),
    index("daily_digests_day_idx").on(t.tenantId, t.day),
    tenantIsolation(),
  ],
);
