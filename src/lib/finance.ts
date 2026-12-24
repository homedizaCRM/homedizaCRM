/**
 * Firm expenses and profit (M47): categories, financial-year months and the profit arithmetic.
 * Money is bigint paise throughout.
 */

/**
 * What a firm spends on, recorded by hand. Ad spend, channel-partner payouts, incentives and
 * referral rewards are not here: they already live in the CRM and come into the profit view by
 * themselves, so recording them again would count them twice.
 */
export const EXPENSE_CATEGORIES = [
  "rent",
  "salaries",
  "office",
  "utilities",
  "travel",
  "marketing",
  "software",
  "professional",
  "taxes",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** Costs the CRM already knows about, by where they come from. */
export const AUTO_COSTS = ["adSpend", "partnerPayouts", "incentives", "referralRewards"] as const;
export type AutoCost = (typeof AUTO_COSTS)[number];

/** Where brokerage comes from: project bookings, rentals (leases), resale deals, anything else. */
export const INCOME_LINES = ["projects", "rentals", "resale", "other"] as const;
export type IncomeLine = (typeof INCOME_LINES)[number];

/** "2026-27" → its twelve months, "2026-04" … "2027-03". */
export function fyMonths(fy: string): string[] {
  const start = Number(fy.slice(0, 4));
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((3 + i) % 12) + 1;
    const y = m >= 4 ? start : start + 1;
    return `${y}-${String(m).padStart(2, "0")}`;
  });
}

/** First and last day of a financial year: ["2026-04-01", "2027-03-31"]. */
export function fyBounds(fy: string): [string, string] {
  const start = Number(fy.slice(0, 4));
  return [`${start}-04-01`, `${start + 1}-03-31`];
}

/** "2026-27" is a well-formed financial year label. */
export const isFy = (v: string) =>
  /^\d{4}-\d{2}$/.test(v) && (Number(v.slice(0, 4)) + 1) % 100 === Number(v.slice(5));

/** The previous financial year: "2026-27" → "2025-26". */
export function prevFy(fy: string): string {
  const s = Number(fy.slice(0, 4)) - 1;
  return `${s}-${String((s + 1) % 100).padStart(2, "0")}`;
}

/** The same day in the next month, clamped to its last day: 31 Jan → 28/29 Feb. */
export function sameDayNextMonth(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Profit as a share of income, one decimal; null when there was no income. */
export function margin(incomePaise: bigint, profitPaise: bigint): number | null {
  if (incomePaise <= 0n) return null;
  return Number((profitPaise * 1000n) / incomePaise) / 10;
}

/** The cost of an expense for profit: what was paid less the GST in it (claimed back as credit). */
export const netCost = (amountPaise: bigint, gstPaise: bigint) => amountPaise - gstPaise;

/** Sum a record of paise. */
export const total = (r: Record<string, bigint>) => Object.values(r).reduce((s, v) => s + v, 0n);
