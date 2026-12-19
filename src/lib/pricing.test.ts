import { describe, expect, it } from "vitest";
import { floorRiseSteps, formatBps, parsePercent, priceUnit, type SheetInput } from "./pricing";

const sheet: SheetInput = {
  basis: "carpet",
  baseRatePaise: 6_500_00n, // ₹6,500 / sq ft
  floorRisePaise: 25_00n, // ₹25 / sq ft per floor
  floorRiseFrom: 5,
  charges: [
    { label: "PLC (garden facing)", kind: "per_sqft", amountPaise: 150_00n },
    { label: "Covered parking", kind: "fixed", amountPaise: 3_00_000_00n },
  ],
  gstBps: 500,
  stampDutyBps: 490,
};

describe("priceUnit", () => {
  it("prices a ground-floor unit without floor rise", () => {
    const p = priceUnit(sheet, { carpetSqft: 1200, superSqft: 1680, floor: 2 })!;
    expect(p.floorRisePaise).toBe(0n);
    expect(p.basicPaise).toBe(78_00_000_00n);
    expect(p.charges.map((c) => c.amountPaise)).toEqual([1_80_000_00n, 3_00_000_00n]);
    expect(p.agreementPaise).toBe(82_80_000_00n);
    expect(p.gstPaise).toBe(4_14_000_00n);
    expect(p.stampDutyPaise).toBe(4_05_720_00n);
    expect(p.totalPaise).toBe(p.agreementPaise + p.gstPaise + p.stampDutyPaise);
  });

  it("adds floor rise from the starting floor upwards", () => {
    expect(floorRiseSteps(4, 5)).toBe(0);
    expect(floorRiseSteps(5, 5)).toBe(1);
    expect(floorRiseSteps(12, 5)).toBe(8);
    const p = priceUnit(sheet, { carpetSqft: 1200, superSqft: null, floor: 12 })!;
    expect(p.ratePaise).toBe(6_700_00n);
    expect(p.basicPaise).toBe(80_40_000_00n);
  });

  it("uses the sheet's area basis and rounds to whole rupees", () => {
    expect(priceUnit(sheet, { carpetSqft: null, superSqft: 1680, floor: 1 })).toBeNull();
    const p = priceUnit(
      { ...sheet, basis: "super", charges: [] },
      { carpetSqft: null, superSqft: 1234.57, floor: 0 },
    )!;
    expect(p.basicPaise % 100n).toBe(0n);
    expect(p.basicPaise).toBe(80_24_705_00n);
  });
});

describe("percent helpers", () => {
  it("round-trips basis points", () => {
    expect(parsePercent("5")).toBe(500);
    expect(parsePercent("4.9%")).toBe(490);
    expect(parsePercent("120")).toBeNull();
    expect(parsePercent("abc")).toBeNull();
    expect(formatBps(490)).toBe("4.9%");
    expect(formatBps(1800)).toBe("18%");
  });
});
