import { describe, expect, it } from "vitest";
import {
  keyFromLabel,
  mergeCustomValues,
  parseCustomValue,
  sensitiveTextReason,
  type CustomFieldDef,
} from "./custom-fields";

const def = (p: Partial<CustomFieldDef>): CustomFieldDef => ({
  key: "f",
  label: "Field",
  type: "text",
  options: [],
  required: false,
  ...p,
});

describe("custom fields", () => {
  it("makes keys from labels", () => {
    expect(keyFromLabel("Preferred floor")).toBe("preferred_floor");
    expect(keyFromLabel("2nd home?")).toBe("f_2nd_home");
  });

  it("refuses identifiers in free text", () => {
    expect(sensitiveTextReason("Near the temple")).toBeNull();
    expect(sensitiveTextReason("call 98251 50001")).not.toBeNull();
    expect(sensitiveTextReason("a@b.in")).not.toBeNull();
    expect(sensitiveTextReason("PAN ABCDE1234F")).not.toBeNull();
    expect(sensitiveTextReason("2345 6789 0123")).not.toBeNull();
    expect(sensitiveTextReason("Floor 12, wing B")).toBeNull();
  });

  it("parses each type", () => {
    expect(parseCustomValue(def({ type: "number" }), "1,250")).toEqual({ ok: true, value: 1250 });
    expect(parseCustomValue(def({ type: "number" }), "abc").ok).toBe(false);
    expect(parseCustomValue(def({ type: "date" }), "2026-12-19")).toEqual({
      ok: true,
      value: "2026-12-19",
    });
    const sel = def({ type: "select", options: ["East", "West"] });
    expect(parseCustomValue(sel, "East").ok).toBe(true);
    expect(parseCustomValue(sel, "North").ok).toBe(false);
    const multi = def({ type: "multiselect", options: ["Gym", "Pool"] });
    expect(parseCustomValue(multi, ["Gym", "Gym"])).toEqual({ ok: true, value: ["Gym"] });
    expect(parseCustomValue(def({ type: "boolean" }), false)).toEqual({ ok: true, value: false });
    expect(parseCustomValue(def({ required: true }), " ").ok).toBe(false);
  });

  it("merges, keeps archived values and drops unknown keys", () => {
    const defs = [def({ key: "floor", type: "number" }), def({ key: "note" })];
    const r = mergeCustomValues(
      defs,
      { old_field: "kept", note: "x" },
      {
        floor: "7",
        note: "",
        junk: "y",
      },
    );
    expect(r).toEqual({ ok: true, values: { old_field: "kept", floor: 7 } });
    const bad = mergeCustomValues(defs, {}, { floor: "seven" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors)).toEqual(["custom.floor"]);
  });

  it("file fields keep the uploaded attachment id; the form can't change it", () => {
    const id = "01937a3e-1111-7000-8000-000000000001";
    const defs = [def({ key: "letter", type: "file" })];
    expect(parseCustomValue(defs[0]!, id)).toEqual({ ok: true, value: id });
    expect(parseCustomValue(defs[0]!, "not-a-uuid").ok).toBe(false);
    const r = mergeCustomValues(
      defs,
      { letter: id },
      { letter: "01937a3e-2222-7000-8000-0000000000ff" },
    );
    expect(r).toEqual({ ok: true, values: { letter: id } });
    const required = mergeCustomValues(
      [def({ key: "letter", type: "file", required: true })],
      {},
      {},
    );
    expect(required.ok).toBe(false);
  });
});
