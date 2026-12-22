/**
 * M27 lead scoring: how likely an open lead is to buy soon, from 0 to 100, with the reasons. It uses
 * only what the CRM already knows about the lead (stage, calls, visits, quotes, replies, recency),
 * never the buyer's contact details. Pure, so it can be unit-tested and explained line by line.
 */

export const SCORE_BANDS = ["hot", "warm", "cold"] as const;
export type ScoreBand = (typeof SCORE_BANDS)[number];
export const HOT_AT = 70;
export const WARM_AT = 40;
export const BASE_SCORE = 30;
/** A lead that left Hot within this many days shows on the "went cold" list. */
export const COOLED_WINDOW_DAYS = 7;
/** Scores older than this are refreshed by the sweep, so quiet leads lose points over time. */
export const RESCORE_AFTER_HOURS = 6;

export const SCORE_FACTORS = [
  "stage",
  "call_interested",
  "call_back",
  "call_not_interested",
  "visit_upcoming",
  "visit_hot",
  "visit_warm",
  "visit_cold",
  "visit_not_interested",
  "quote_viewed",
  "quote_made",
  "re_enquiry",
  "whatsapp_read",
  "tag_hot",
  "requirement",
  "recent_3d",
  "recent_7d",
  "quiet_30d",
  "quiet_60d",
] as const;
export type ScoreFactor = (typeof SCORE_FACTORS)[number];
export type ScoreLine = { key: ScoreFactor; points: number };

export const POINTS: Record<Exclude<ScoreFactor, "stage">, number> = {
  call_interested: 15,
  call_back: 5,
  call_not_interested: -25,
  visit_upcoming: 12,
  visit_hot: 18,
  visit_warm: 8,
  visit_cold: -8,
  visit_not_interested: -25,
  quote_viewed: 12,
  quote_made: 5,
  re_enquiry: 10,
  whatsapp_read: 5,
  tag_hot: 8,
  requirement: 5,
  recent_3d: 10,
  recent_7d: 5,
  quiet_30d: -10,
  quiet_60d: -20,
};
export const STAGE_MAX_POINTS = 20;

/** What the scorer reads for one lead. Dates are instants; null = never. */
export type ScoreSignals = {
  /** The lead's stage among the pipeline's open stages: 0-based index and count. */
  stageIndex: number;
  openStages: number;
  lastCallOutcome: string | null;
  lastCallAt: Date | null;
  upcomingVisit: boolean;
  lastVisitInterest: string | null;
  lastVisitAt: Date | null;
  quoteViewedAt: Date | null;
  quoteMadeAt: Date | null;
  reEnquiryAt: Date | null;
  whatsappReadAt: Date | null;
  tags: readonly string[];
  hasBudget: boolean;
  hasSize: boolean;
  hasPlace: boolean;
  lastActivityAt: Date;
};

const DAY = 86_400_000;
const within = (d: Date | null, days: number, now: Date) =>
  d !== null && now.getTime() - d.getTime() <= days * DAY;

export const bandOf = (score: number): ScoreBand =>
  score >= HOT_AT ? "hot" : score >= WARM_AT ? "warm" : "cold";

export function scoreLead(s: ScoreSignals, now: Date) {
  const lines: ScoreLine[] = [];
  const add = (key: ScoreFactor, points = POINTS[key as Exclude<ScoreFactor, "stage">]) => {
    if (points) lines.push({ key, points });
  };
  if (s.openStages > 1)
    add(
      "stage",
      Math.round(
        (STAGE_MAX_POINTS * Math.min(s.stageIndex, s.openStages - 1)) / (s.openStages - 1),
      ),
    );
  if (within(s.lastCallAt, 30, now)) {
    if (s.lastCallOutcome === "interested" || s.lastCallOutcome === "visit_planned")
      add("call_interested");
    else if (s.lastCallOutcome === "call_back") add("call_back");
    else if (s.lastCallOutcome === "not_interested") add("call_not_interested");
  }
  if (s.upcomingVisit) add("visit_upcoming");
  if (within(s.lastVisitAt, 45, now)) {
    if (s.lastVisitInterest === "hot") add("visit_hot");
    else if (s.lastVisitInterest === "warm") add("visit_warm");
    else if (s.lastVisitInterest === "cold") add("visit_cold");
    else if (s.lastVisitInterest === "not_interested") add("visit_not_interested");
  }
  if (within(s.quoteViewedAt, 14, now)) add("quote_viewed");
  else if (within(s.quoteMadeAt, 30, now)) add("quote_made");
  if (within(s.reEnquiryAt, 30, now)) add("re_enquiry");
  if (within(s.whatsappReadAt, 14, now)) add("whatsapp_read");
  if (s.tags.some((t) => t.toLowerCase() === "hot")) add("tag_hot");
  if (s.hasBudget && s.hasSize && s.hasPlace) add("requirement");
  const idle = (now.getTime() - s.lastActivityAt.getTime()) / DAY;
  if (idle <= 3) add("recent_3d");
  else if (idle <= 7) add("recent_7d");
  else if (idle > 60) add("quiet_60d");
  else if (idle > 30) add("quiet_30d");
  const raw = lines.reduce((n, l) => n + l.points, BASE_SCORE);
  const score = Math.max(0, Math.min(100, raw));
  // Biggest reasons first, so the top line is the one worth saying out loud.
  lines.sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  return { score, band: bandOf(score), factors: lines };
}
