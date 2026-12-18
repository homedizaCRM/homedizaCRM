import { describe, expect, it } from "vitest";
import { formatPhone, maskEmail, maskPhone, normalizePhone } from "./phone";

describe("phone", () => {
  it("normalises Indian numbers to E.164", () => {
    expect(normalizePhone("98765 43210")).toBe("+919876543210");
    expect(normalizePhone("+91-98765-43210")).toBe("+919876543210");
    expect(normalizePhone("09876543210")).toBe("+919876543210");
    expect(normalizePhone("919876543210")).toBe("+919876543210");
    expect(normalizePhone("0091 98765 43210")).toBe("+919876543210");
    expect(normalizePhone("+1 415 555 2671")).toBe("+14155552671");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("+91 0123456789")).toBeNull();
    expect(normalizePhone("")).toBeNull();
  });
  it("masks like 98XXXXXX21", () => {
    expect(maskPhone("+919876543221")).toBe("98XXXXXX21");
    expect(formatPhone("+919876543210")).toBe("+91 98765 43210");
    expect(maskEmail("asha@example.com")).toBe("a•••@example.com");
  });
});
