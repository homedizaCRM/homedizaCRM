/** Display helpers shared by the analytics views (M40, M41). */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12" → "Dec". */
export const shortMonth = (key: string) => MONTHS[Number(key.slice(5, 7)) - 1] ?? key;

/** Whole-number percentage; 0 when there is nothing to divide by. */
export const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

/** Paise (as text or bigint) to whole rupees, for chart heights only (display uses formatINR). */
export const rupees = (p: string | bigint | null | undefined) =>
  Number((typeof p === "bigint" ? p : BigInt(p ?? "0")) / 100n);

/** Month keys from `count - 1` months before `month` up to `month`, oldest first. */
export function lastMonths(month: string, count: number): string[] {
  const [y, mo] = month.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(y, mo - 1 - (count - 1 - i), 1)).toISOString().slice(0, 7),
  );
}

/** Activity kinds that count as a touch: the team reaching the buyer, or the buyer reaching back. */
export const TOUCH_KINDS = [
  "call",
  "whatsapp",
  "note_added",
  "visit_scheduled",
  "visit_updated",
  "task_done",
  "shared",
  "inbound",
  "re_enquiry",
] as const;
const TOUCH = new Set<string>(TOUCH_KINDS);
const DAY_MS = 86_400_000;
export const PULSE_WEEKS = 8;

export type LeadPulse = {
  ageDays: number;
  touches: number;
  /** Days since the last touch; null when there has been none. */
  lastTouchDays: number | null;
  calls: number;
  whatsapp: number;
  visits: number;
  notes: number;
  /** Touches per week, oldest first; the last entry is the 7 days up to now. */
  weekly: number[];
};

/**
 * M41: a lead's engagement at a glance, from its activity history (any order). Pure: the
 * caller passes `now`, so it is easy to test and never runs during a client render.
 */
export function leadPulse(
  items: readonly { kind: string; at: Date }[],
  createdAt: Date,
  now: Date,
): LeadPulse {
  const weekly = Array.from({ length: PULSE_WEEKS }, () => 0);
  let last: number | null = null;
  const n = { touches: 0, calls: 0, whatsapp: 0, visits: 0, notes: 0 };
  for (const a of items) {
    if (!TOUCH.has(a.kind)) continue;
    const t = a.at.getTime();
    n.touches++;
    if (a.kind === "call") n.calls++;
    else if (a.kind === "whatsapp") n.whatsapp++;
    else if (a.kind === "visit_scheduled") n.visits++;
    else if (a.kind === "note_added") n.notes++;
    if (last === null || t > last) last = t;
    const weeksAgo = Math.floor((now.getTime() - t) / (7 * DAY_MS));
    if (weeksAgo >= 0 && weeksAgo < PULSE_WEEKS) weekly[PULSE_WEEKS - 1 - weeksAgo]!++;
  }
  return {
    ageDays: Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / DAY_MS)),
    ...n,
    lastTouchDays: last === null ? null : Math.max(0, Math.floor((now.getTime() - last) / DAY_MS)),
    weekly,
  };
}
