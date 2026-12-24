import { describe, expect, it } from "vitest";
import { fyBounds, fyMonths, isFy, margin, netCost, prevFy, sameDayNextMonth } from "./finance";

describe("financial year helpers", () => {
  it("lists April to March", () => {
    const m = fyMonths("2026-27");
    expect(m).toHaveLength(12);
    expect(m[0]).toBe("2026-04");
    expect(m[8]).toBe("2026-12");
    expect(m[9]).toBe("2027-01");
    expect(m[11]).toBe("2027-03");
    expect(fyBounds("2026-27")).toEqual(["2026-04-01", "2027-03-31"]);
    expect(prevFy("2026-27")).toBe("2025-26");
    expect(prevFy("2000-01")).toBe("1999-00");
  });

  it("checks labels", () => {
    expect(isFy("2026-27")).toBe(true);
    expect(isFy("1999-00")).toBe(true);
    expect(isFy("2026-28")).toBe(false);
    expect(isFy("2026")).toBe(false);
  });

  it("moves a day to next month, clamped", () => {
    expect(sameDayNextMonth("2026-12-05")).toBe("2027-01-05");
    expect(sameDayNextMonth("2027-01-31")).toBe("2027-02-28");
    expect(sameDayNextMonth("2028-01-31")).toBe("2028-02-29");
  });

  it("works out margin and net cost", () => {
    expect(margin(1_000_00n, 250_00n)).toBe(25);
    expect(margin(3_00n, 1_00n)).toBe(33.3);
    expect(margin(0n, -5n)).toBeNull();
    expect(margin(100n, -50n)).toBe(-50);
    expect(netCost(11_800_00n, 1_800_00n)).toBe(10_000_00n);
  });
});
