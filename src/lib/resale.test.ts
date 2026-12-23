import { describe, expect, it } from "vitest";
import { belowAsking, nextStep, onTable } from "./resale";

describe("resale helpers", () => {
  it("works out the gap to the asking price", () => {
    expect(belowAsking(1_00_00_000_00n, 95_00_000_00n)).toBe(5);
    expect(belowAsking(1_00_00_000_00n, 1_02_00_000_00n)).toBe(-2);
    expect(belowAsking(80_00_000_00n, 77_00_000_00n)).toBe(3.7);
    expect(belowAsking(null, 1n)).toBeNull();
  });

  it("steps a deal forward and stops at the end", () => {
    expect(nextStep("token")).toBe("agreement");
    expect(nextStep("agreement")).toBe("registered");
    expect(nextStep("registered")).toBeNull();
    expect(nextStep("cancelled")).toBeNull();
  });

  it("puts the seller's counter on the table", () => {
    expect(onTable({ amountPaise: 10n, counterPaise: 12n, status: "countered" })).toBe(12n);
    expect(onTable({ amountPaise: 10n, counterPaise: 12n, status: "open" })).toBe(10n);
  });
});
