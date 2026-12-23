import { describe, expect, it } from "vitest";
import { callbackAt, skipUntil } from "./call-queue";

// 23 Dec 2026, 2:30 pm IST.
const afternoon = new Date("2026-12-23T09:00:00Z");
// 23 Dec 2026, 7:30 pm IST.
const night = new Date("2026-12-23T14:00:00Z");

describe("calling queue times", () => {
  it("skips for three hours or until 10 am tomorrow", () => {
    expect(skipUntil(afternoon, "later").toISOString()).toBe("2026-12-23T12:00:00.000Z");
    expect(skipUntil(afternoon, "tomorrow").toISOString()).toBe("2026-12-24T04:30:00.000Z");
    expect(skipUntil(night, "tomorrow").toISOString()).toBe("2026-12-24T04:30:00.000Z");
  });
  it("offers call-backs in an hour, this evening and tomorrow morning", () => {
    expect(callbackAt(afternoon, "hour")).toBe("2026-12-23T15:30");
    expect(callbackAt(afternoon, "evening")).toBe("2026-12-23T18:00");
    expect(callbackAt(night, "evening")).toBe("2026-12-24T18:00");
    expect(callbackAt(afternoon, "tomorrow")).toBe("2026-12-24T11:00");
  });
});
