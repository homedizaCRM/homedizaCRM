/** M40 owner dashboard: shared by server and UI. */

export const OVERVIEW_WARNINGS = [
  "waiting",
  "overdueTasks",
  "noFeedback",
  "hotQuiet",
  "failedMessages",
  "holdsExpiring",
] as const;
export type OverviewWarning = (typeof OVERVIEW_WARNINGS)[number];

/** Where each warning's "See them" link goes (lists that already exist). */
export const WARNING_LINKS: Record<OverviewWarning, string> = {
  waiting: "/leads?view=waiting",
  overdueTasks: "/leads?followup=overdue",
  noFeedback: "/leads?followup=no_feedback",
  hotQuiet: "/leads?band=hot&idle=3",
  failedMessages: "/today",
  holdsExpiring: "/inventory",
};

/** Hot leads with no activity for this many days count as "going quiet". */
export const HOT_QUIET_DAYS = 3;
/** Failed WhatsApp messages from the last this many days (as on Today). */
export const FAILED_DAYS = 7;
/** Buyer payments due within this many days. */
export const DUE_SOON_DAYS = 7;

/** "2026-12-23" → { from: "2026-12-01", to (exclusive): "2026-12-24" } and the same days last month. */
export function monthToDate(today: string) {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const pad = (n: number) => String(n).padStart(2, "0");
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const pd = Math.min(d, lastDay);
  const prevNext = new Date(Date.UTC(py, pm - 1, pd + 1)).toISOString().slice(0, 10);
  return {
    month: `${y}-${pad(m)}`,
    from: `${y}-${pad(m)}-01`,
    to: next,
    prevFrom: `${py}-${pad(pm)}-01`,
    prevTo: prevNext,
    day: d,
  };
}
