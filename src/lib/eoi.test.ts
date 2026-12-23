import { describe, expect, it } from "vitest";
import { floorBandOf, prefScore, queueLabel, rankUnits } from "./eoi";

describe("EOI helpers", () => {
  it("labels the queue", () => {
    expect(queueLabel(7)).toBe("#007");
    expect(queueLabel(1234)).toBe("#1234");
  });

  it("splits floors into thirds", () => {
    expect(floorBandOf(2, 12)).toBe("low");
    expect(floorBandOf(4, 12)).toBe("low");
    expect(floorBandOf(5, 12)).toBe("mid");
    expect(floorBandOf(9, 12)).toBe("high");
    expect(floorBandOf(null, 12)).toBeNull();
  });

  it("scores and ranks flats against wishes", () => {
    const prefs = {
      bhk: [3],
      towerId: "a",
      floorBand: "high" as const,
      budgetMaxPaise: 9_000_000_000n,
    };
    const u = (bhk: number, floor: number, towerId: string, price: bigint, unitNumber: string) => ({
      bhk,
      floor,
      towerId,
      pricePaise: price,
      unitNumber,
    });
    expect(prefScore(u(3, 11, "a", 8_000_000_000n, "A-1101"), prefs, 12)).toBe(4);
    expect(prefScore(u(2, 2, "b", 9_500_000_000n, "B-201"), prefs, 12)).toBe(0);
    expect(
      prefScore(
        u(2, 2, "b", 1n, "B-201"),
        { bhk: [], towerId: null, floorBand: "any", budgetMaxPaise: null },
        12,
      ),
    ).toBe(4);
    const ranked = rankUnits(
      [u(2, 2, "b", 5n, "B-201"), u(3, 11, "a", 8n, "A-1102"), u(3, 11, "a", 8n, "A-1101")],
      prefs,
      12,
    );
    expect(ranked.map((r) => r.unitNumber)).toEqual(["A-1101", "A-1102", "B-201"]);
  });
});
