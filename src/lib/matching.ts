/**
 * Lead ↔ unit scoring. Pure and shared by the server queries and tests. Each criterion the buyer
 * gave counts towards the score; criteria they left empty are ignored, so a buyer who only gave a
 * budget is not punished for having no locality. A unit in a project the buyer asked about gets
 * a bonus. Every score comes with the reasons behind it.
 */
import type { PossessionTimeline } from "./lead-options";

export type MatchCriteria = {
  budgetMinPaise: bigint | null;
  budgetMaxPaise: bigint | null;
  bhk: number[];
  propertyTypes: string[];
  localities: string[];
  possessionTimeline: PossessionTimeline | null;
  projectIds: string[];
};

export type MatchUnit = {
  pricePaise: bigint | null;
  bhk: number | null;
  propertyType: string;
  locality: string | null;
  projectId: string | null;
  /** Ready to move: resale, a ready project, or possession already reached. */
  ready: boolean;
  /** yyyy-mm-dd, for units still under construction. */
  possessionDate: string | null;
};

export type Criterion = "budget" | "bhk" | "locality" | "type" | "possession" | "project";
export type Fit = "good" | "near" | "off";
export type MatchReason = { criterion: Criterion; fit: Fit; detail?: "over" | "under" };
export type MatchScore = { score: number; reasons: MatchReason[] };

const WEIGHT: Record<Exclude<Criterion, "project">, number> = {
  budget: 35,
  bhk: 25,
  locality: 20,
  possession: 10,
  type: 10,
};
const PROJECT_BONUS = 15;
/** A unit up to 10 % over budget is "near". Brokers know buyers stretch. */
export const BUDGET_STRETCH = 1.1;
/** Below 75 % of the buyer's minimum, the unit is likely not what they want. */
const BUDGET_FLOOR = 0.75;

const TIMELINE_MONTHS: Record<PossessionTimeline, number | null> = {
  immediate: 0,
  within_3m: 3,
  within_6m: 6,
  within_12m: 12,
  flexible: null,
};

/** Whether the buyer gave anything we can match on. */
export function hasCriteria(c: MatchCriteria) {
  return (
    c.budgetMinPaise !== null ||
    c.budgetMaxPaise !== null ||
    c.bhk.length > 0 ||
    c.propertyTypes.length > 0 ||
    c.localities.length > 0 ||
    (c.possessionTimeline !== null && c.possessionTimeline !== "flexible") ||
    c.projectIds.length > 0
  );
}

const norm = (s: string) => s.trim().toLowerCase();

/** Whole months from `today` to `date` (both yyyy-mm-dd), never negative. */
export function monthsUntil(today: string, date: string) {
  const [y1, m1, d1] = today.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = date.split("-").map(Number) as [number, number, number];
  const months = (y2 - y1) * 12 + (m2 - m1) + (d2 > d1 ? 1 : 0);
  return Math.max(0, months);
}

function budgetFit(c: MatchCriteria, price: bigint): MatchReason {
  const max = c.budgetMaxPaise;
  const min = c.budgetMinPaise;
  // bigint math in basis points keeps it exact for crore-sized numbers
  if (max !== null && price > max) {
    return price * 100n <= max * BigInt(Math.round(BUDGET_STRETCH * 100))
      ? { criterion: "budget", fit: "near", detail: "over" }
      : { criterion: "budget", fit: "off", detail: "over" };
  }
  if (min !== null && price * 100n < min * BigInt(Math.round(BUDGET_FLOOR * 100))) {
    return { criterion: "budget", fit: "near", detail: "under" };
  }
  return { criterion: "budget", fit: "good" };
}

const credit = (fit: Fit, near: number) => (fit === "good" ? 1 : fit === "near" ? near : 0);

export function scoreMatch(c: MatchCriteria, u: MatchUnit, today: string): MatchScore {
  const reasons: MatchReason[] = [];
  let earned = 0;
  let possible = 0;
  const add = (r: MatchReason, near: number) => {
    const w = WEIGHT[r.criterion as keyof typeof WEIGHT];
    reasons.push(r);
    possible += w;
    earned += w * credit(r.fit, near);
  };

  if ((c.budgetMinPaise !== null || c.budgetMaxPaise !== null) && u.pricePaise !== null) {
    const r = budgetFit(c, u.pricePaise);
    add(r, r.detail === "under" ? 0.4 : 0.5);
  }
  if (c.bhk.length && u.bhk !== null) {
    const fit: Fit = c.bhk.includes(u.bhk)
      ? "good"
      : c.bhk.some((b) => Math.abs(b - u.bhk!) === 1)
        ? "near"
        : "off";
    add({ criterion: "bhk", fit }, 0.4);
  }
  if (c.localities.length && u.locality) {
    const l = norm(u.locality);
    const fit: Fit = c.localities.some((x) => {
      const n = norm(x);
      return n.length > 0 && (l.includes(n) || n.includes(l));
    })
      ? "good"
      : "off";
    add({ criterion: "locality", fit }, 0);
  }
  if (c.propertyTypes.length) {
    add({ criterion: "type", fit: c.propertyTypes.includes(u.propertyType) ? "good" : "off" }, 0);
  }
  const limit = c.possessionTimeline ? TIMELINE_MONTHS[c.possessionTimeline] : null;
  if (limit !== null) {
    const months = u.ready ? 0 : u.possessionDate ? monthsUntil(today, u.possessionDate) : null;
    if (months !== null) {
      const fit: Fit = months <= limit ? "good" : months <= limit + 6 ? "near" : "off";
      add({ criterion: "possession", fit }, 0.5);
    }
  }

  let score = possible ? Math.round((100 * earned) / possible) : 0;
  if (u.projectId && c.projectIds.includes(u.projectId)) {
    reasons.unshift({ criterion: "project", fit: "good" });
    score = possible ? Math.min(100, score + PROJECT_BONUS) : 70;
  }
  // Good reasons first, then near, then off, so the card reads "why it fits" before "watch out".
  const order: Record<Fit, number> = { good: 0, near: 1, off: 2 };
  reasons.sort((a, b) => order[a.fit] - order[b.fit]);
  return { score, reasons };
}

/** Only show matches at or above this score. */
export const MIN_MATCH_SCORE = 50;
export const MAX_SHARE_UNITS = 12;
export const SHARE_DAYS = [1, 3, 7, 14, 30] as const;
