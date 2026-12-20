/** M15 developer mandates: kinds, commission slabs and progress maths (shared by server and UI). */

export const MANDATE_KINDS = ["exclusive", "non_exclusive"] as const;
export type MandateKind = (typeof MANDATE_KINDS)[number];

/** Remind before a mandate ends. */
export const MANDATE_ENDING_DAYS = 30;

/** From the `fromUnit`-th unit sold under the mandate, brokerage is `bps` (2 % = 200). */
export type CommissionSlab = { fromUnit: number; bps: number };

/** The rate for the `n`-th unit sold (1-based): the highest slab that has started. 0 if none. */
export function slabRate(slabs: readonly CommissionSlab[], n: number): number {
  let rate = 0;
  for (const s of [...slabs].sort((a, b) => a.fromUnit - b.fromUnit))
    if (s.fromUnit <= n) rate = s.bps;
  return rate;
}

export type MandatePhase = "upcoming" | "active" | "ended";

/** Dates are IST calendar days as YYYY-MM-DD; comparing the strings compares the days. */
export function mandatePhase(m: { startsOn: string; endsOn: string }, today: string): MandatePhase {
  if (today < m.startsOn) return "upcoming";
  if (today > m.endsOn) return "ended";
  return "active";
}

/** Whole percent of a target reached, capped at 999 so a bar never overflows its label. */
export function progressPct(done: bigint | number, target: bigint | number | null): number | null {
  if (target === null) return null;
  const t = Number(target);
  if (t <= 0) return null;
  return Math.min(999, Math.floor((Number(done) / t) * 100));
}
