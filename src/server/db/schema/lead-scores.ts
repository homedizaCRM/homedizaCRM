/**
 * M27 lead scores: one row per open lead, refreshed when something happens on the lead and by the
 * sweep (so quiet leads cool down). The reasons are factor keys and points only, never PII.
 */
import {
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { SCORE_BANDS, type ScoreLine } from "@/lib/lead-score";
import { tenantId, tenantIsolation } from "./_helpers";

export const scoreBand = pgEnum("score_band", SCORE_BANDS);

export const leadScores = pgTable(
  "lead_scores",
  {
    tenantId: tenantId(),
    leadId: uuid().notNull(),
    score: smallint().notNull(),
    band: scoreBand().notNull(),
    factors: jsonb().$type<ScoreLine[]>().notNull().default([]),
    /** When the lead last became Hot, and when it last dropped out of Hot. */
    hotAt: timestamp({ withTimezone: true }),
    cooledAt: timestamp({ withTimezone: true }),
    /** The cooling the owner was told about (one bell per cooling). */
    cooledNotifiedAt: timestamp({ withTimezone: true }),
    scoredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.leadId] }),
    index("lead_scores_band_idx").on(t.tenantId, t.band, t.score),
    index("lead_scores_scored_idx").on(t.tenantId, t.scoredAt),
    tenantIsolation(),
  ],
);
