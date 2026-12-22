import { describe, expect, it } from "vitest";
import { bandOf, BASE_SCORE, scoreLead, type ScoreSignals } from "./lead-score";

const now = new Date("2026-12-22T06:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
const base: ScoreSignals = {
  stageIndex: 0,
  openStages: 5,
  lastCallOutcome: null,
  lastCallAt: null,
  upcomingVisit: false,
  lastVisitInterest: null,
  lastVisitAt: null,
  quoteViewedAt: null,
  quoteMadeAt: null,
  reEnquiryAt: null,
  whatsappReadAt: null,
  tags: [],
  hasBudget: false,
  hasSize: false,
  hasPlace: false,
  lastActivityAt: ago(10),
};

describe("lead score", () => {
  it("starts from the base for a lead with nothing known", () => {
    const r = scoreLead(base, now);
    expect(r.score).toBe(BASE_SCORE);
    expect(r.band).toBe("cold");
    expect(r.factors).toEqual([]);
  });

  it("is hot after a keen site visit, a viewed quote and a recent call", () => {
    const r = scoreLead(
      {
        ...base,
        stageIndex: 3,
        lastCallOutcome: "interested",
        lastCallAt: ago(1),
        lastVisitInterest: "hot",
        lastVisitAt: ago(2),
        quoteViewedAt: ago(1),
        lastActivityAt: ago(1),
      },
      now,
    );
    // 30 + stage 15 + visit 18 + call 15 + quote 12 + recent 10 = 100.
    expect(r.score).toBe(100);
    expect(r.band).toBe("hot");
    expect(r.factors[0]).toEqual({ key: "visit_hot", points: 18 });
  });

  it("drops for a buyer who said no and has gone quiet", () => {
    const r = scoreLead(
      { ...base, lastCallOutcome: "not_interested", lastCallAt: ago(20), lastActivityAt: ago(70) },
      now,
    );
    expect(r.score).toBe(0);
    expect(r.factors.map((f) => f.key)).toEqual(["call_not_interested", "quiet_60d"]);
  });

  it("ignores old signals", () => {
    const r = scoreLead(
      {
        ...base,
        lastCallOutcome: "interested",
        lastCallAt: ago(40),
        quoteViewedAt: ago(20),
        quoteMadeAt: ago(25),
        lastVisitInterest: "hot",
        lastVisitAt: ago(50),
      },
      now,
    );
    // Only the quote made within 30 days counts.
    expect(r.factors).toEqual([{ key: "quote_made", points: 5 }]);
  });

  it("counts a full requirement, the hot tag and a read WhatsApp", () => {
    const r = scoreLead(
      {
        ...base,
        tags: ["Hot"],
        hasBudget: true,
        hasSize: true,
        hasPlace: true,
        whatsappReadAt: ago(3),
      },
      now,
    );
    expect(r.score).toBe(BASE_SCORE + 8 + 5 + 5);
  });

  it("bands at 70 and 40", () => {
    expect(bandOf(70)).toBe("hot");
    expect(bandOf(69)).toBe("warm");
    expect(bandOf(40)).toBe("warm");
    expect(bandOf(39)).toBe("cold");
  });
});
