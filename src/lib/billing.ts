/**
 * HomedizaCRM's own subscription: how a firm pays Homediza. Pure rules shared by the server and the
 * screens. Money in integer paise; dates as Date.
 *
 * Pricing (product owner, December 2026): ₹499 per user per month plus GST, 14-day free trial,
 * then 7 days' grace, then read-only until paid. Nothing is ever deleted for non-payment.
 */

export const TRIAL_DAYS = 14;
export const GRACE_DAYS = 7;
/** ₹499 in paise. The live price comes from env (BILLING_PRICE_PER_SEAT_PAISE); this is the default. */
export const DEFAULT_PRICE_PER_SEAT_PAISE = 49_900n;
/** 18 % GST on software subscriptions. */
export const SAAS_GST_BPS = 1800;
/** Show the trial reminder this many days before the end. */
export const REMIND_DAYS = 5;

export const SUBSCRIPTION_STATUSES = [
  "trialing",
  "active",
  "past_due",
  "comped",
  "cancelled",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export type BillingPhase =
  /** Free trial running. */
  | "trial"
  /** Paid and current. */
  | "active"
  /** Trial or paid period ended; still fully usable for GRACE_DAYS. */
  | "grace"
  /** Grace is over: view and export only, until paid. */
  | "read_only"
  /** Free account (Homediza's own or a partner firm). Never billed. */
  | "comped";

export type SubscriptionLike = {
  status: SubscriptionStatus;
  trialEndsAt: Date;
  currentPeriodEnd: Date | null;
};

export type BillingState = {
  phase: BillingPhase;
  readOnly: boolean;
  /** When the current phase ends (trial end, paid-through date, or grace end). Null when open-ended. */
  endsAt: Date | null;
  /** Whole days until endsAt, never negative. */
  daysLeft: number | null;
  /** Whether the firm should be nudged to pay now. */
  remind: boolean;
};

const DAY = 86_400_000;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const daysUntil = (end: Date, now: Date) =>
  Math.max(0, Math.ceil((end.getTime() - now.getTime()) / DAY));

/** Where a firm stands right now. Dates decide; the stored status only says which dates apply. */
export function billingState(sub: SubscriptionLike | null, now: Date = new Date()): BillingState {
  // No row yet: the context loader starts a trial on first use, so this is only a fallback. Treat
  // it as unrestricted rather than locking anyone out by accident.
  if (!sub || sub.status === "comped")
    return { phase: "comped", readOnly: false, endsAt: null, daysLeft: null, remind: false };

  const paidThrough =
    sub.status === "trialing" ? sub.trialEndsAt : (sub.currentPeriodEnd ?? sub.trialEndsAt);
  if (now < paidThrough) {
    const daysLeft = daysUntil(paidThrough, now);
    if (sub.status === "trialing")
      return {
        phase: "trial",
        readOnly: false,
        endsAt: paidThrough,
        daysLeft,
        remind: daysLeft <= REMIND_DAYS,
      };
    // A cancelled plan stays usable until the end of what was paid for.
    return { phase: "active", readOnly: false, endsAt: paidThrough, daysLeft, remind: false };
  }
  const graceEnd = addDays(paidThrough, GRACE_DAYS);
  if (now < graceEnd)
    return {
      phase: "grace",
      readOnly: false,
      endsAt: graceEnd,
      daysLeft: daysUntil(graceEnd, now),
      remind: true,
    };
  return { phase: "read_only", readOnly: true, endsAt: null, daysLeft: null, remind: true };
}

/** Seats billed: active members, minus roles the plan gives free (policy decides which). */
export function billableSeats(
  activeByRole: Record<string, number>,
  freeRoles: readonly string[],
): number {
  let n = 0;
  for (const [role, count] of Object.entries(activeByRole))
    if (!freeRoles.includes(role)) n += count;
  return Math.max(1, n);
}

/** One month of the plan: seats × price. GST is added by the invoice (invoiceTotals). */
export function monthlyTaxable(seats: number, pricePerSeatPaise: bigint): bigint {
  return BigInt(Math.max(1, seats)) * pricePerSeatPaise;
}

/** The same day next month (31 Jan -> 28/29 Feb), at the same time. */
export function addMonth(d: Date): Date {
  const out = new Date(d.getTime());
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + 1);
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last));
  return out;
}

export function trialEnd(from: Date = new Date()): Date {
  return addDays(from, TRIAL_DAYS);
}
