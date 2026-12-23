import { describe, expect, it } from "vitest";
import {
  checklistInput,
  checklistProgress,
  daysUntil,
  possessionStatus,
  reminderDue,
  snagText,
} from "./possession";

describe("possession status", () => {
  const base = { possessionOn: null, offerOn: null, handedOverOn: null, openSnags: 0 };
  it("moves from not set to handed over", () => {
    expect(possessionStatus(base)).toBe("not_set");
    expect(possessionStatus({ ...base, possessionOn: "2027-03-01" })).toBe("upcoming");
    expect(possessionStatus({ ...base, possessionOn: "2027-03-01", offerOn: "2027-02-01" })).toBe(
      "ready",
    );
    expect(
      possessionStatus({
        ...base,
        offerOn: "2027-02-01",
        openSnags: 2,
        possessionOn: "2027-03-01",
      }),
    ).toBe("snagging");
    expect(possessionStatus({ ...base, openSnags: 2, handedOverOn: "2027-03-02" })).toBe(
      "handed_over",
    );
  });
});

describe("possession reminders", () => {
  const none = { r30: null, r7: null };
  it("sends the 30-day one, then the 7-day one, each once", () => {
    expect(daysUntil("2027-01-22", "2026-12-23")).toBe(30);
    expect(reminderDue("2027-01-22", "2026-12-23", none)).toBe(30);
    expect(reminderDue("2027-02-22", "2026-12-23", none)).toBeNull();
    expect(reminderDue("2027-01-22", "2026-12-24", { r30: "2026-12-23", r7: null })).toBeNull();
    expect(reminderDue("2026-12-30", "2026-12-23", { r30: "2026-12-01", r7: null })).toBe(7);
    expect(reminderDue("2026-12-23", "2026-12-23", { r30: null, r7: null })).toBe(7);
    expect(reminderDue("2026-12-30", "2026-12-24", { r30: "x", r7: "2026-12-23" })).toBeNull();
    expect(reminderDue("2026-12-20", "2026-12-23", none)).toBeNull();
    expect(reminderDue(null, "2026-12-23", none)).toBeNull();
  });
});

describe("checklist", () => {
  it("counts done items over the fixed list", () => {
    expect(checklistProgress({ keys: "2027-01-01", possession_letter: "2026-12-20" })).toEqual({
      done: 2,
      total: 7,
    });
    expect(checklistInput.safeParse({ keys: "2027-01-01" }).success).toBe(true);
    expect(checklistInput.safeParse({ keys: "tomorrow" }).success).toBe(false);
    expect(checklistInput.safeParse({ nope: "2027-01-01" }).success).toBe(false);
  });
  it("rejects Aadhaar-shaped snag text", () => {
    expect(snagText.safeParse("Kitchen tap leaks").success).toBe(true);
    expect(snagText.safeParse("Aadhaar 2345 6789 0123").success).toBe(false);
  });
});
