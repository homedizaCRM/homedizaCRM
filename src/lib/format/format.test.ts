import { describe, expect, it } from "vitest";
import {
  financialYear,
  formatBhk,
  formatDate,
  formatINRWords,
  formatDateTime,
  formatINR,
  formatINRFull,
  formatPerSqft,
  formatPriceRange,
  perSqft,
} from ".";

const cr = (n: number) => BigInt(Math.round(n * 10_000_000 * 100));
const lakh = (n: number) => BigInt(Math.round(n * 100_000 * 100));

describe("INR formatting", () => {
  it("formats lakh and crore like the site", () => {
    expect(formatINR(lakh(96))).toBe("₹96 L");
    expect(formatINR(cr(1.85))).toBe("₹1.85 Cr");
    expect(formatINR(cr(2.7))).toBe("₹2.7 Cr");
    expect(formatINR(lakh(45.5))).toBe("₹45.5 L");
    expect(formatINR(493_800n)).toBe("₹4,938");
    expect(formatINR(0n)).toBe("₹0");
  });
  it("formats ranges", () => {
    expect(formatPriceRange(cr(1.85), cr(2.72))).toBe("₹1.85 – 2.72 Cr");
    expect(formatPriceRange(lakh(62), lakh(96))).toBe("₹62 – 96 L");
    expect(formatPriceRange(lakh(96), cr(1.2))).toBe("₹96 L – 1.2 Cr");
    expect(formatPriceRange(null, null)).toBe("Price on request");
    expect(formatPriceRange(cr(1), cr(1))).toBe("₹1 Cr");
  });
  it("formats per sq ft and full amounts with Indian grouping", () => {
    expect(formatPerSqft(599_300n)).toBe("₹5,993 / sq ft");
    expect(formatPerSqft(perSqft(cr(1.2), 2002))).toBe("₹5,994 / sq ft");
    expect(formatINRFull(cr(1.85))).toBe("₹1,85,00,000");
    expect(formatINRFull(12_345_650n, { paise: true })).toBe("₹1,23,456.50");
  });
});

describe("dates", () => {
  it("formats in Asia/Kolkata", () => {
    expect(formatDate("2026-12-18T20:00:00Z")).toBe("19 Dec 2026"); // 1:30 am IST next day
    expect(formatDate("2026-12-18T10:00:00Z")).toBe("18 Dec 2026");
    expect(formatDate("2027-09-30")).toBe("30 Sep 2027");
    expect(formatDate("2026-06-05T00:00:00+05:30")).toBe("5 Jun 2026");
    expect(formatDateTime("2026-12-18T10:00:00Z")).toBe("18 Dec 2026, 3:30 pm");
  });
  it("computes the Indian financial year", () => {
    expect(financialYear("2026-12-18T10:00:00Z")).toBe("2026-27");
    expect(financialYear("2027-03-31T10:00:00Z")).toBe("2026-27");
    expect(financialYear("2027-03-31T19:00:00Z")).toBe("2027-28"); // already 1 Apr in IST
    expect(financialYear("2026-04-01T00:00:00+05:30")).toBe("2026-27");
  });
  it("formats BHK", () => {
    expect(formatBhk([3, 2])).toBe("2, 3 BHK");
  });
});

describe("parseINR", () => {
  it("reads Indian amounts", async () => {
    const { parseINR } = await import("./index");
    expect(parseINR("96 L")).toBe(9_600_000_00n);
    expect(parseINR("1.85 Cr")).toBe(18_500_000_00n);
    expect(parseINR("1,85,00,000")).toBe(18_500_000_00n);
    expect(parseINR("₹45000")).toBe(45_000_00n);
    expect(parseINR("2.5cr")).toBe(25_000_000_00n);
    expect(parseINR("80 lakh")).toBe(8_000_000_00n);
    expect(parseINR("abc")).toBeNull();
    expect(parseINR("0")).toBeNull();
  });
});

describe("formatINRWords", () => {
  it("writes amounts the Indian way", () => {
    expect(formatINRWords(0n)).toBe("Rupees Zero only");
    expect(formatINRWords(18_520_000_00n)).toBe(
      "Rupees One Crore Eighty-Five Lakh Twenty Thousand only",
    );
    expect(formatINRWords(9_600_000_00n)).toBe("Rupees Ninety-Six Lakh only");
    expect(formatINRWords(1_050n)).toBe("Rupees Ten and Fifty Paise only");
    expect(formatINRWords(123_456_789_00n)).toBe(
      "Rupees Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine only",
    );
    expect(formatINRWords(1_250_000_000_00n)).toBe("Rupees One Hundred Twenty-Five Crore only");
  });
});
