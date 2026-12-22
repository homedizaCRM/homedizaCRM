/**
 * M32 morning digest: shared types and plain helpers (client and server).
 * Counts only: the email names no buyer and holds no phone or email address, just a link.
 */
export const DIGEST_STATUSES = ["sent", "empty", "off", "no_email", "failed"] as const;
export type DigestStatus = (typeof DIGEST_STATUSES)[number];

/** Hot leads untouched for this many days count as "gone quiet". */
export const QUIET_DAYS = 3;
/** Buyer payments due within this many days. */
export const PAYMENT_WINDOW_DAYS = 7;
/** Digest rows are kept this long. */
export const DIGEST_KEEP_DAYS = 90;

export type DigestCounts = {
  visits: number;
  pickups: number;
  tasksToday: number;
  overdue: number;
  waiting: number;
  hotQuiet: number;
  wentCold: number;
  paymentsDue: number;
  paymentsOverdue: number;
  /** Managers: their team or firm, for yesterday and today. */
  team?: {
    newLeads: number;
    visitsDone: number;
    noShows: number;
    bookings: number;
    bookingValuePaise: string;
    visitsToday: number;
    overdueTasks: number;
  };
};

/** Nothing worth an email. */
export function isEmptyDigest(c: DigestCounts): boolean {
  const mine =
    c.visits + c.tasksToday + c.overdue + c.waiting + c.hotQuiet + c.wentCold + c.paymentsDue;
  const team = c.team
    ? c.team.newLeads +
      c.team.visitsDone +
      c.team.bookings +
      c.team.visitsToday +
      c.team.overdueTasks
    : 0;
  return mine + c.paymentsOverdue + team === 0;
}
