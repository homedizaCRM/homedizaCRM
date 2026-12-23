/** M39 lead source quality: shared by server and UI. */

/** A source needs at least this many leads before the report calls it good or weak. */
export const MIN_LEADS_FOR_VERDICT = 5;
/** "Many leads, no bookings" starts here. */
export const MANY_LEADS = 10;
/** "Hard to reach": this share of a source's leads were lost as unreachable. */
export const UNREACHABLE_SHARE = 0.25;
/** "Slow to call": the median first call took longer than this many times the firm's target. */
export const SLOW_FACTOR = 2;

export const SOURCE_INSIGHTS = [
  "best",
  "cheapest",
  "slow",
  "unreachable",
  "manyNoBookings",
  "spendNoBookings",
] as const;
export type SourceInsight = (typeof SOURCE_INSIGHTS)[number];

/** Whole-number percentage, or null when there is nothing to divide by. */
export const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : null);

/** "45 min", "3 h 10 min", "2 d 4 h". */
export function minutesLabel(m: number | null): string {
  if (m === null) return "—";
  const v = Math.round(m);
  if (v < 60) return `${v} min`;
  if (v < 1440) {
    const h = Math.floor(v / 60);
    const r = v % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  }
  const d = Math.floor(v / 1440);
  const h = Math.floor((v % 1440) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
}
