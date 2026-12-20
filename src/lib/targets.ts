import { z } from "zod";

/** M23 team targets and incentives. */
export const INCENTIVE_KINDS = ["booking", "bonus"] as const;
export type IncentiveKind = (typeof INCENTIVE_KINDS)[number];
export const INCENTIVE_STATUSES = ["pending", "approved", "paid", "cancelled"] as const;
export type IncentiveStatus = (typeof INCENTIVE_STATUSES)[number];

/** Roles that sell, listed on the Team page even without a target. */
export const SELLING_ROLES = ["sales_manager", "sales_agent", "telecaller"] as const;

/**
 * The firm's incentive plan: a share of the brokerage on each confirmed booking the agent closed
 * (basis points: 10 % = 1000), and an optional bonus for meeting the month's booking-value target.
 */
export const incentivePlan = z.object({
  enabled: z.boolean().default(false),
  shareBps: z.number().int().min(0).max(5000).default(1000),
  bonusPaise: z
    .union([z.bigint(), z.string().regex(/^\d+$/), z.number().int()])
    .transform((v) => String(v))
    .default("0"),
});
export type IncentivePlan = z.output<typeof incentivePlan>;
export const DEFAULT_INCENTIVE_PLAN: IncentivePlan = {
  enabled: false,
  shareBps: 1000,
  bonusPaise: "0",
};

/** "2026-12" → "2026-12-01"; null if not a month. */
export function monthStart(month: string): string | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  return m ? `${m[1]}-${m[2]}-01` : null;
}

/** The first day of the month after. */
export function nextMonthStart(start: string): string {
  const [y, m] = start.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

export function prevMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Progress as a whole percent, capped for bars (the label shows the real number). */
export const pct = (done: number | bigint, target: number | bigint) => {
  const t = Number(target);
  if (t <= 0) return null;
  return Math.round((Number(done) / t) * 100);
};
