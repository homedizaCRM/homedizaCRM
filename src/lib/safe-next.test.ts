import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps same-site paths and rejects everything else", () => {
    expect(safeNext("/invite/abc")).toBe("/invite/abc");
    expect(safeNext("/leads?stage=new")).toBe("/leads?stage=new");
    for (const bad of [
      undefined,
      "",
      "//evil.example",
      "https://evil.example",
      "/\\evil",
      "javascript:x",
    ])
      expect(safeNext(bad)).toBe("/today");
  });
});
