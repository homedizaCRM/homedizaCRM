/** M22 brokerage collections: ageing buckets for money the firm is owed. */
export const AGEING_BUCKETS = ["notDue", "d1_30", "d31_60", "d61_90", "d90plus"] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

/** Days past the due date (0 or less means not due yet). */
export function daysPastDue(dueOn: string | null, today: string): number {
  if (!dueOn) return 0;
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function ageingBucket(days: number): AgeingBucket {
  if (days <= 0) return "notDue";
  if (days <= 30) return "d1_30";
  if (days <= 60) return "d31_60";
  if (days <= 90) return "d61_90";
  return "d90plus";
}

export const emptyBuckets = (): Record<AgeingBucket, bigint> => ({
  notDue: 0n,
  d1_30: 0n,
  d31_60: 0n,
  d61_90: 0n,
  d90plus: 0n,
});

/** Follow-up notes on paid or cancelled invoices are deleted this long after they were written. */
export const FOLLOWUP_RETENTION_DAYS = 730;
