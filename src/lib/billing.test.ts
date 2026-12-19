import { describe, expect, it } from "vitest";
import { addMonth, billableSeats, billingState, monthlyTaxable } from "./billing";

const d = (s: string) => new Date(s);

describe("billingState", () => {
  const trial = {
    status: "trialing" as const,
    trialEndsAt: d("2026-12-20T00:00:00Z"),
    currentPeriodEnd: null,
  };

  it("runs the trial, then 7 days of grace, then read-only", () => {
    expect(billingState(trial, d("2026-12-10T00:00:00Z"))).toMatchObject({
      phase: "trial",
      readOnly: false,
      daysLeft: 10,
      remind: false,
    });
    expect(billingState(trial, d("2026-12-17T00:00:00Z"))).toMatchObject({
      phase: "trial",
      remind: true,
    });
    expect(billingState(trial, d("2026-12-22T00:00:00Z"))).toMatchObject({
      phase: "grace",
      readOnly: false,
      daysLeft: 5,
    });
    expect(billingState(trial, d("2026-12-27T00:00:01Z"))).toMatchObject({
      phase: "read_only",
      readOnly: true,
    });
  });

  it("uses the paid-through date once paid, and grace after a missed payment", () => {
    const paid = {
      status: "active" as const,
      trialEndsAt: d("2026-11-01T00:00:00Z"),
      currentPeriodEnd: d("2027-01-15T00:00:00Z"),
    };
    expect(billingState(paid, d("2026-12-20T00:00:00Z"))).toMatchObject({
      phase: "active",
      readOnly: false,
    });
    expect(billingState({ ...paid, status: "past_due" }, d("2027-01-18T00:00:00Z"))).toMatchObject({
      phase: "grace",
    });
    expect(billingState(paid, d("2027-01-23T00:00:00Z"))).toMatchObject({ phase: "read_only" });
  });

  it("never restricts a free firm, or a firm with no subscription row", () => {
    expect(billingState({ ...trial, status: "comped" }, d("2030-01-01"))).toMatchObject({
      phase: "comped",
      readOnly: false,
    });
    expect(billingState(null)).toMatchObject({ readOnly: false });
  });
});

describe("seats and money", () => {
  it("bills working members, not channel partners, and at least one seat", () => {
    expect(
      billableSeats({ owner: 1, sales_agent: 4, channel_partner: 3 }, ["channel_partner"]),
    ).toBe(5);
    expect(billableSeats({ channel_partner: 2 }, ["channel_partner"])).toBe(1);
  });

  it("multiplies seats by the price in paise", () => {
    expect(monthlyTaxable(5, 49_900n)).toBe(249_500n);
  });

  it("adds a month, clamping to the end of a short month", () => {
    expect(addMonth(d("2027-01-31T10:00:00Z")).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addMonth(d("2026-12-19T10:00:00Z")).toISOString()).toBe("2027-01-19T10:00:00.000Z");
  });
});
