import { describe, expect, it } from "vitest";
import { amountInWords, commissionFor, invoiceNumber, invoiceTotals } from "./invoice";

describe("invoice maths", () => {
  it("works out brokerage to the rupee", () => {
    expect(commissionFor(1_86_35_000_00n, 200)).toBe(3_72_700_00n);
    expect(commissionFor(97_54_321_00n, 150)).toBe(1_46_315_00n);
  });

  it("splits GST by state and totals the lines", () => {
    const lines = [{ amountPaise: 3_00_000_00n }, { amountPaise: 72_700_00n }];
    const same = invoiceTotals(lines, 1800, "24", "24");
    expect(same.taxablePaise).toBe(3_72_700_00n);
    expect(same.cgstPaise + same.sgstPaise).toBe(67_086_00n);
    expect(same.igstPaise).toBe(0n);
    expect(same.totalPaise).toBe(4_39_786_00n);
    const other = invoiceTotals(lines, 1800, "24", "27");
    expect(other.igstPaise).toBe(67_086_00n);
    expect(other.cgstPaise).toBe(0n);
  });

  it("numbers invoices per financial year within 16 characters", () => {
    expect(invoiceNumber("HDZ", "2026-27", 1)).toBe("HDZ/2026-27/0001");
    expect(invoiceNumber("ABC", "2026-27", 12)).toHaveLength(16);
  });

  it("writes amounts in Indian words", () => {
    expect(amountInWords(4_39_786_00n)).toBe(
      "Rupees Four Lakh Thirty Nine Thousand Seven Hundred Eighty Six Only",
    );
    expect(amountInWords(1_86_35_000_50n)).toBe(
      "Rupees One Crore Eighty Six Lakh Thirty Five Thousand and Fifty Paise Only",
    );
    expect(amountInWords(100_00n)).toBe("Rupees One Hundred Only");
  });
});
