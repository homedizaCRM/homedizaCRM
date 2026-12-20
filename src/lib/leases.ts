/** Lease dates, shared by the server and the lease form. Dates are ISO `YYYY-MM-DD`, in IST. */

/** Last day of a term: start + months − 1 day ("2026-01-01", 11 → "2026-11-30"). */
export function leaseEnd(startOn: string, months: number): string {
  const [y, m, d] = startOn.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  // Clamp to the month's last day (31 Jan + 1 month → 28/29 Feb), then step back one day.
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  target.setUTCDate(target.getUTCDate() - 1);
  return target.toISOString().slice(0, 10);
}

/** The day after a date. */
export function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `today` to `date` (negative when past). */
export function daysUntil(today: string, date: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

/** Rent after a yearly increase in basis points, rounded to the rupee. */
export function escalatedRent(rentPaise: bigint, bps: number): bigint {
  if (!bps) return rentPaise;
  const raised = (rentPaise * BigInt(10_000 + bps)) / 10_000n;
  return (raised / 100n) * 100n;
}
