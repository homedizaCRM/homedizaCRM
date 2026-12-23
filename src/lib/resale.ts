/** M46 resale offers and deals: shared lists and small calculations (client and server). */

export const OFFER_STATUSES = ["open", "countered", "accepted", "declined", "withdrawn"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];
/** Offers still being talked about. */
export const LIVE_OFFER: readonly OfferStatus[] = ["open", "countered"];

export const DEAL_STATUSES = ["token", "agreement", "registered", "cancelled"] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];
/** The steps a deal moves through, in order. */
export const DEAL_STEPS = ["token", "agreement", "registered"] as const;

/** Title papers a broker collects from the seller before registration. */
export const TITLE_PAPERS = [
  "title_chain",
  "index_ii",
  "share_certificate",
  "society_noc",
  "loan_closure",
  "property_tax",
  "encumbrance",
] as const;
export type TitlePaper = (typeof TITLE_PAPERS)[number];

/** How far an amount is below (positive) or above (negative) the asking price, in whole percent. */
export function belowAsking(askingPaise: bigint | null, amountPaise: bigint): number | null {
  if (askingPaise === null || askingPaise <= 0n) return null;
  return Number(((askingPaise - amountPaise) * 1000n) / askingPaise) / 10;
}

/** The step after `s`, or null at the end (and for a cancelled deal). */
export function nextStep(s: DealStatus): DealStatus | null {
  const i = DEAL_STEPS.indexOf(s as (typeof DEAL_STEPS)[number]);
  return i >= 0 && i < DEAL_STEPS.length - 1 ? DEAL_STEPS[i + 1]! : null;
}

/** The amount on the table: the seller's counter when there is one, else the buyer's offer. */
export const onTable = (o: {
  amountPaise: bigint;
  counterPaise: bigint | null;
  status: OfferStatus;
}) => (o.status === "countered" && o.counterPaise !== null ? o.counterPaise : o.amountPaise);
