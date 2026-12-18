import { describe, expect, it } from "vitest";
import { diff, redact } from ".";

describe("audit redaction", () => {
  it("drops ciphertext and hashes, redacts unmasked PII and keeps masked values", () => {
    const out = redact({
      name: "Asha",
      email: "asha@example.com",
      phone: "+919876543221",
      maskedPhone: "98XXXXXX21",
      ownerPhone: "98XXXXXX21",
      emailEnc: "v1.1.abc",
      phone_hash: "h",
      pan: "ABCDE1234F",
      bankAccountNumber: "1234",
      price: 18_500_000_000n,
      at: new Date("2026-12-18T00:00:00Z"),
      inviteEmail: "as•••@example.com",
    });
    expect(out).toEqual({
      name: "Asha",
      email: "[redacted]",
      phone: "[redacted]",
      maskedPhone: "98XXXXXX21",
      ownerPhone: "98XXXXXX21",
      pan: "[redacted]",
      bankAccountNumber: "[redacted]",
      price: "18500000000",
      at: "2026-12-18T00:00:00.000Z",
      inviteEmail: "as•••@example.com",
    });
  });

  it("diff keeps only changed keys", () => {
    expect(diff({ a: 1, b: 2, c: [1] }, { a: 1, b: 3, c: [1, 2] })).toEqual({
      before: { b: 2, c: [1] },
      after: { b: 3, c: [1, 2] },
    });
  });
});
