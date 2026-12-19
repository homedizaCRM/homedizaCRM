import { describe, expect, it } from "vitest";
import { hhmmToMinute, minutesUntil, minuteToHHMM, slaDueAt } from "./sla";

const day = { startMinute: 9 * 60, endMinute: 21 * 60 };
const ist = (s: string) => new Date(`${s}+05:30`);

describe("slaDueAt", () => {
  it("adds minutes inside the workday", () => {
    expect(slaDueAt(ist("2026-12-18T10:00:00"), 15, day)).toEqual(ist("2026-12-18T10:15:00"));
  });
  it("carries over the end of the day", () => {
    expect(slaDueAt(ist("2026-12-18T20:50:00"), 15, day)).toEqual(ist("2026-12-19T09:05:00"));
  });
  it("starts the clock at opening for night leads", () => {
    expect(slaDueAt(ist("2026-12-18T23:30:00"), 15, day)).toEqual(ist("2026-12-19T09:15:00"));
    expect(slaDueAt(ist("2026-12-18T06:00:00"), 30, day)).toEqual(ist("2026-12-18T09:30:00"));
  });
  it("spans several days for long SLAs", () => {
    expect(slaDueAt(ist("2026-12-18T09:00:00"), 12 * 60 + 60, day)).toEqual(
      ist("2026-12-19T10:00:00"),
    );
  });
  it("runs round the clock when the workday is the whole day", () => {
    const from = ist("2026-12-18T23:30:00");
    expect(slaDueAt(from, 15, { startMinute: 0, endMinute: 1440 })).toEqual(
      ist("2026-12-18T23:45:00"),
    );
  });
});

describe("helpers", () => {
  it("counts minutes either way", () => {
    const now = ist("2026-12-18T10:00:00");
    expect(minutesUntil(ist("2026-12-18T10:09:30"), now)).toBe(10);
    expect(minutesUntil(ist("2026-12-18T09:48:00"), now)).toBe(-12);
  });
  it("converts times", () => {
    expect(minuteToHHMM(570)).toBe("09:30");
    expect(hhmmToMinute("21:00")).toBe(1260);
    expect(hhmmToMinute("25:00")).toBeNull();
  });
});
