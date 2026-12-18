import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { keyVersionOf, open, seal, unwrapBytes, wrapBytes } from "./aead";
import { blindIndexWith } from "./blind-index";

describe("AES-256-GCM envelope format", () => {
  const key = randomBytes(32);

  it("round-trips and uses a fresh IV each time", () => {
    const a = seal(key, 3, "+919876543221", "t1|contacts|phone");
    const b = seal(key, 3, "+919876543221", "t1|contacts|phone");
    expect(a).not.toBe(b);
    expect(a).not.toContain("9876543221");
    expect(keyVersionOf(a)).toBe(3);
    expect(open(key, a, "t1|contacts|phone")).toBe("+919876543221");
  });

  it("fails if moved to another tenant, table or column (AAD)", () => {
    const c = seal(key, 1, "ABCDE1234F", "t1|contacts|pan");
    expect(() => open(key, c, "t2|contacts|pan")).toThrow();
    expect(() => open(key, c, "t1|contacts|phone")).toThrow();
  });

  it("detects tampering and wrong keys", () => {
    const c = seal(key, 1, "hello", "x");
    const parts = c.split(".");
    parts[3] = Buffer.from("jello").toString("base64url");
    expect(() => open(key, parts.join("."), "x")).toThrow();
    expect(() => open(randomBytes(32), c, "x")).toThrow();
    expect(() => seal(randomBytes(16), 1, "x", "x")).toThrow();
  });

  it("wraps data keys", () => {
    const kek = randomBytes(32);
    const dek = randomBytes(32);
    const w = wrapBytes(kek, dek, "tenant=t1");
    expect(unwrapBytes(kek, w, "tenant=t1").equals(dek)).toBe(true);
    expect(() => unwrapBytes(kek, w, "tenant=t2")).toThrow();
  });
});

describe("blind index", () => {
  const secret = randomBytes(32);
  it("is deterministic within a scope and differs across scopes and kinds", () => {
    const a = blindIndexWith(secret, "tenant-a", "phone", "+919876543221");
    expect(blindIndexWith(secret, "tenant-a", "phone", "+919876543221")).toBe(a);
    expect(blindIndexWith(secret, "tenant-b", "phone", "+919876543221")).not.toBe(a);
    expect(blindIndexWith(secret, "tenant-a", "email", "+919876543221")).not.toBe(a);
    expect(a).not.toContain("9876");
  });
});
