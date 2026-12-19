import { describe, expect, it } from "vitest";
import { istDateKey, istDayStart, parseIstLocal, toIstLocal } from "./ist";

describe("IST helpers", () => {
  it("reads datetime-local values as IST", () => {
    expect(parseIstLocal("2026-12-19T15:30")?.toISOString()).toBe("2026-12-19T10:00:00.000Z");
    expect(parseIstLocal("2026-12-19T03:00")?.toISOString()).toBe("2026-12-18T21:30:00.000Z");
    expect(parseIstLocal("2026-02-30T10:00")).toBeNull();
    expect(parseIstLocal("2026-12-19 10:00")).toBeNull();
  });
  it("round-trips and finds the IST day", () => {
    const d = new Date("2026-12-18T20:00:00Z"); // 01:30 on 19 Dec in India
    expect(toIstLocal(d)).toBe("2026-12-19T01:30");
    expect(istDateKey(d)).toBe("2026-12-19");
    expect(istDayStart(d).toISOString()).toBe("2026-12-18T18:30:00.000Z");
    expect(istDayStart(d, 1).toISOString()).toBe("2026-12-19T18:30:00.000Z");
  });
});
