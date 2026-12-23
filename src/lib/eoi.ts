/**
 * M43 pre-launch EOI (expression of interest): a buyer pays a refundable token before a project
 * launches, gets a queue number, and is offered a flat in queue order on launch day.
 */

export const EOI_STATUSES = ["active", "converted", "refunded"] as const;
export type EoiStatus = (typeof EOI_STATUSES)[number];

export const FLOOR_BANDS = ["any", "low", "mid", "high"] as const;
export type FloorBand = (typeof FLOOR_BANDS)[number];

/** Token limits: ₹1,000 to ₹1 Cr, in paise. */
export const EOI_TOKEN_MIN = 1_000_00n;
export const EOI_TOKEN_MAX = 1_00_00_000_00n;

/** "#007": queue numbers read as a short ticket. */
export const queueLabel = (n: number) => `#${String(n).padStart(3, "0")}`;

/** Which third of the building a floor is in, given the top floor of the project. */
export function floorBandOf(
  floor: number | null,
  topFloor: number,
): Exclude<FloorBand, "any"> | null {
  if (floor === null || topFloor <= 0) return null;
  const third = topFloor / 3;
  if (floor <= third) return "low";
  if (floor <= 2 * third) return "mid";
  return "high";
}

export type EoiPrefs = {
  bhk: number[];
  towerId: string | null;
  floorBand: FloorBand;
  budgetMaxPaise: bigint | null;
};
export type UnitForMatch = {
  bhk: number | null;
  floor: number | null;
  towerId: string | null;
  pricePaise: bigint | null;
};

/**
 * How well a flat fits a buyer's wishes: one point each for BHK, tower, floor band and budget
 * (a wish left open counts as met). 4 is a full match.
 */
export function prefScore(u: UnitForMatch, p: EoiPrefs, topFloor: number) {
  let s = 0;
  if (!p.bhk.length || (u.bhk !== null && p.bhk.includes(u.bhk))) s++;
  if (!p.towerId || u.towerId === p.towerId) s++;
  if (p.floorBand === "any" || floorBandOf(u.floor, topFloor) === p.floorBand) s++;
  if (p.budgetMaxPaise === null || (u.pricePaise !== null && u.pricePaise <= p.budgetMaxPaise)) s++;
  return s;
}

/** Units sorted best fit first, then by price and unit number, for the allot dialog. */
export function rankUnits<T extends UnitForMatch & { unitNumber: string }>(
  units: T[],
  p: EoiPrefs,
  topFloor: number,
) {
  return units
    .map((u) => ({ ...u, score: prefScore(u, p, topFloor) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number((a.pricePaise ?? 0n) - (b.pricePaise ?? 0n)) ||
        a.unitNumber.localeCompare(b.unitNumber, "en", { numeric: true }),
    );
}
