import { describe, expect, it } from "vitest";
import { lastMonths, leadPulse, pct, shortMonth } from "./analytics";

const now = new Date("2026-12-23T10:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe("lead pulse", () => {
  it("counts touches by kind, the last touch and touches per week", () => {
    const p = leadPulse(
      [
        { kind: "call", at: daysAgo(1) },
        { kind: "call", at: daysAgo(9) },
        { kind: "whatsapp", at: daysAgo(2) },
        { kind: "visit_scheduled", at: daysAgo(15) },
        { kind: "note_added", at: daysAgo(3) },
        { kind: "updated", at: daysAgo(0) }, // not a touch
        { kind: "stage_changed", at: daysAgo(0) }, // not a touch
        { kind: "inbound", at: daysAgo(70) }, // older than 8 weeks
      ],
      daysAgo(80),
      now,
    );
    expect(p).toMatchObject({ ageDays: 80, touches: 6, calls: 2, whatsapp: 1, visits: 1 });
    expect(p.notes).toBe(1);
    expect(p.lastTouchDays).toBe(1);
    expect(p.weekly).toHaveLength(8);
    expect(p.weekly.at(-1)).toBe(3);
    expect(p.weekly.at(-2)).toBe(1);
    expect(p.weekly.at(-3)).toBe(1);
    expect(p.weekly.reduce((a, b) => a + b, 0)).toBe(5);
  });

  it("has no last touch for a lead nobody has reached", () => {
    const p = leadPulse([{ kind: "created", at: daysAgo(0) }], daysAgo(0), now);
    expect(p.touches).toBe(0);
    expect(p.lastTouchDays).toBeNull();
    expect(p.ageDays).toBe(0);
  });
});

describe("analytics helpers", () => {
  it("formats months and percentages", () => {
    expect(shortMonth("2026-12")).toBe("Dec");
    expect(pct(1, 3)).toBe(33);
    expect(pct(4, 0)).toBe(0);
    expect(lastMonths("2026-01", 2)).toEqual(["2025-12", "2026-01"]);
  });
});
