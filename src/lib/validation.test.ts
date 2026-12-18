import { describe, expect, it } from "vitest";
import { containsAadhaar, noAadhaar } from "./validation";
import { splitGst } from "./gst";

describe("Aadhaar guard", () => {
  it("rejects 12-digit Aadhaar-shaped values", () => {
    expect(containsAadhaar("2345 6789 0123")).toBe(true);
    expect(containsAadhaar("aadhaar 234567890123 ok")).toBe(true);
    expect(containsAadhaar("2345-6789-0123")).toBe(true);
    expect(noAadhaar.safeParse("Buyer Aadhaar 9876 5432 1098").success).toBe(false);
  });
  it("allows phones, last-4 and ordinary text", () => {
    expect(containsAadhaar("+91 98765 43210")).toBe(false);
    expect(containsAadhaar("Aadhaar ending 0123")).toBe(false);
    expect(containsAadhaar("Budget 1.2 Cr, 3 BHK")).toBe(false);
    expect(containsAadhaar("1234 5678 9012")).toBe(false); // starts with 1: not a valid Aadhaar
  });
});

describe("GST split", () => {
  it("uses CGST + SGST within a state and IGST across states", () => {
    expect(splitGst(100_000_00n, 1800, "24", "24")).toEqual({
      cgst: 9_000_00n,
      sgst: 9_000_00n,
      igst: 0n,
    });
    expect(splitGst(100_000_00n, 1800, "24", "27")).toEqual({
      cgst: 0n,
      sgst: 0n,
      igst: 18_000_00n,
    });
    const odd = splitGst(101n, 1800, "24", "24");
    expect(odd.cgst + odd.sgst).toBe(18n);
  });
});
