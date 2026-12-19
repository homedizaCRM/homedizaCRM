import { describe, expect, it } from "vitest";
import {
  hasCriteria,
  monthsUntil,
  scoreMatch,
  type MatchCriteria,
  type MatchUnit,
} from "./matching";

const cr = (n: number) => BigInt(Math.round(n * 1_00_00_000 * 100));
const lead: MatchCriteria = {
  budgetMinPaise: cr(1.5),
  budgetMaxPaise: cr(2),
  bhk: [3],
  propertyTypes: ["apartment"],
  localities: ["Motera"],
  possessionTimeline: "within_12m",
  projectIds: [],
};
const unit: MatchUnit = {
  pricePaise: cr(1.9),
  bhk: 3,
  propertyType: "apartment",
  locality: "Motera",
  projectId: "p1",
  ready: false,
  possessionDate: "2027-06-30",
};
const today = "2026-12-19";

describe("scoreMatch", () => {
  it("scores a unit that fits everything at 100 with good reasons", () => {
    const r = scoreMatch(lead, unit, today);
    expect(r.score).toBe(100);
    expect(r.reasons.every((x) => x.fit === "good")).toBe(true);
    expect(r.reasons.map((x) => x.criterion).sort()).toEqual(
      ["bhk", "budget", "locality", "possession", "type"].sort(),
    );
  });

  it("gives partial credit for a stretch budget and a near BHK", () => {
    const r = scoreMatch(lead, { ...unit, pricePaise: cr(2.15), bhk: 4 }, today);
    expect(r.reasons.find((x) => x.criterion === "budget")).toEqual({
      criterion: "budget",
      fit: "near",
      detail: "over",
    });
    expect(r.reasons.find((x) => x.criterion === "bhk")?.fit).toBe("near");
    // budget 35*.5 + bhk 25*.4 + 20 + 10 + 10 = 67.5 of 100
    expect(r.score).toBe(68);
    expect(r.reasons.at(-1)?.fit).toBe("near");
  });

  it("marks far over budget, wrong locality and late possession as off", () => {
    const r = scoreMatch(
      lead,
      { ...unit, pricePaise: cr(3), locality: "Bopal", possessionDate: "2029-01-01" },
      today,
    );
    expect(r.reasons.filter((x) => x.fit === "off").map((x) => x.criterion)).toEqual([
      "budget",
      "locality",
      "possession",
    ]);
    expect(r.score).toBe(35);
  });

  it("ignores criteria the buyer left empty and adds a bonus for a project they asked about", () => {
    const only: MatchCriteria = {
      ...lead,
      budgetMinPaise: null,
      bhk: [],
      propertyTypes: [],
      localities: [],
      possessionTimeline: null,
      projectIds: ["p1"],
      budgetMaxPaise: cr(1.8),
    };
    const r = scoreMatch(only, unit, today);
    expect(r.reasons[0]).toEqual({ criterion: "project", fit: "good" });
    // budget near (0.5) → 50, + 15 bonus
    expect(r.score).toBe(65);
    expect(hasCriteria({ ...only, budgetMaxPaise: null, projectIds: [] })).toBe(false);
  });

  it("treats ready units as immediate and counts months to possession", () => {
    expect(monthsUntil("2026-12-19", "2027-03-01")).toBe(3);
    expect(monthsUntil("2026-12-19", "2026-01-01")).toBe(0);
    const r = scoreMatch(
      { ...lead, possessionTimeline: "immediate" },
      { ...unit, ready: true },
      today,
    );
    expect(r.reasons.find((x) => x.criterion === "possession")?.fit).toBe("good");
  });
});
