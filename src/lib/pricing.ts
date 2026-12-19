/**
 * Unit pricing from a project's price sheet. Pure and integer-only: money in paise (bigint),
 * area in sq ft with two decimals (held as hundredths), rates in basis points.
 */

export type ChargeKind = "per_sqft" | "fixed";
export type SheetCharge = { label: string; kind: ChargeKind; amountPaise: bigint };

export type SheetInput = {
  basis: "carpet" | "super";
  baseRatePaise: bigint;
  floorRisePaise: bigint;
  floorRiseFrom: number;
  charges: SheetCharge[];
  gstBps: number;
  stampDutyBps: number;
};

export type UnitInput = {
  carpetSqft: number | null;
  superSqft: number | null;
  floor: number | null;
};

export type PriceBreakdown = {
  areaSqft: number;
  ratePaise: bigint;
  floorRisePaise: bigint;
  basicPaise: bigint;
  charges: { label: string; amountPaise: bigint }[];
  agreementPaise: bigint;
  gstPaise: bigint;
  stampDutyPaise: bigint;
  totalPaise: bigint;
};

const hundredths = (sqft: number) => BigInt(Math.round(sqft * 100));
/** Round half up, for non-negative values. */
const div = (n: bigint, d: bigint) => (n + d / 2n) / d;
const bps = (amount: bigint, rate: number) => div(amount * BigInt(rate), 10_000n);
/** Round to the nearest rupee, as price lists do. */
const rupee = (p: bigint) => div(p, 100n) * 100n;

/** Floors that pay floor rise: from `floorRiseFrom` upwards, one step per floor. */
export function floorRiseSteps(floor: number | null, from: number): number {
  if (floor === null || floor < from) return 0;
  return floor - from + 1;
}

/** Null when the unit has no area for the sheet's basis. */
export function priceUnit(sheet: SheetInput, unit: UnitInput): PriceBreakdown | null {
  const area = sheet.basis === "carpet" ? unit.carpetSqft : unit.superSqft;
  if (!area || area <= 0) return null;
  const a = hundredths(area);
  const rise = sheet.floorRisePaise * BigInt(floorRiseSteps(unit.floor, sheet.floorRiseFrom));
  const rate = sheet.baseRatePaise + rise;
  const basic = rupee(div(rate * a, 100n));
  const charges = sheet.charges.map((c) => ({
    label: c.label,
    amountPaise: c.kind === "fixed" ? c.amountPaise : rupee(div(c.amountPaise * a, 100n)),
  }));
  const agreement = charges.reduce((s, c) => s + c.amountPaise, basic);
  const gst = rupee(bps(agreement, sheet.gstBps));
  const stamp = rupee(bps(agreement, sheet.stampDutyBps));
  return {
    areaSqft: area,
    ratePaise: rate,
    floorRisePaise: rise,
    basicPaise: basic,
    charges,
    agreementPaise: agreement,
    gstPaise: gst,
    stampDutyPaise: stamp,
    totalPaise: agreement + gst + stamp,
  };
}

/** "5%" for 500 bps, "4.9%" for 490. */
export const formatBps = (b: number) => `${Number((b / 100).toFixed(2))}%`;

/** Parse "5", "4.9%", "18 %" into basis points (0–10000). */
export function parsePercent(v: string): number | null {
  const m = /^\s*(\d{1,3}(?:\.\d{1,2})?)\s*%?\s*$/.exec(v);
  if (!m) return null;
  const n = Math.round(Number(m[1]) * 100);
  return n >= 0 && n <= 10_000 ? n : null;
}
