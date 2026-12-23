/** M37 price news: what changed in a project and how buyers are told. Shared by server and UI. */

/** What a price alert tells buyers. */
export const PRICE_ALERT_KINDS = ["price_down", "new_units", "rise_coming", "price_up"] as const;
export type PriceAlertKind = (typeof PRICE_ALERT_KINDS)[number];

/** Where a unit's price change came from. */
export const PRICE_EVENT_SOURCES = ["edit", "sheet", "import"] as const;
export type PriceEventSource = (typeof PRICE_EVENT_SOURCES)[number];

export const PRICE_EVENT_KINDS = ["added", "changed"] as const;
export type PriceEventKind = (typeof PRICE_EVENT_KINDS)[number];

/** News covers the last 30 days; Today nudges about the last 7. */
export const NEWS_DAYS = 30;
export const NEWS_TODAY_DAYS = 7;
/** A buyer told about a project is not told about it again for 14 days. */
export const ALERT_QUIET_DAYS = 14;
/** At most this many buyers per send; this many units are matched per project. */
export const MAX_ALERT_BUYERS = 50;
export const MAX_ALERT_UNITS = 30;
export const HEADLINE_MAX = 140;

/** Percent change, one decimal, signed ("+3.2", "-5"). */
export function pctChange(oldPaise: bigint, newPaise: bigint): number {
  if (oldPaise <= 0n) return 0;
  return Math.round(Number(((newPaise - oldPaise) * 1000n) / oldPaise)) / 10;
}
