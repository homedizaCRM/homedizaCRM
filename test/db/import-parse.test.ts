import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { guessMapping, normaliseRow, parseSpreadsheet } from "@/server/domain/imports";

describe("spreadsheet parsing", () => {
  it("reads the first sheet of an .xlsx file", async () => {
    const sheet = await parseSpreadsheet(
      new Uint8Array(await readFile("test/fixtures/leads.xlsx")),
    );
    expect(sheet.headers).toEqual(["Name", "Phone", "Email", "Budget", "BHK"]);
    expect(sheet.rows[0]).toEqual([
      "Excel Buyer",
      "9825012345",
      "excel.buyer@example.com",
      "95 L",
      "3",
    ]);
    const m = guessMapping(sheet.headers);
    expect(m).toMatchObject({ name: 0, phone: 1, email: 2, bhk: 4 });
    const r = normaliseRow(sheet.rows[1]!, { ...m, budgetMax: 3 }, "other");
    expect(r.ok && r.contact.phone).toBe("+919825012346");
    expect(r.ok && r.lead.budgetMax).toBe(1_20_00_000_00n);
  });

  it("reads CSV with a BOM and quoted commas", async () => {
    const csv = '\uFEFFName,Phone,Localities\n"Shah, Amit",9825012347,"Motera, Sabarmati"\n';
    const sheet = await parseSpreadsheet(new TextEncoder().encode(csv));
    expect(sheet.headers[0]).toBe("Name");
    expect(sheet.rows[0]).toEqual(["Shah, Amit", "9825012347", "Motera, Sabarmati"]);
  });

  it("explains rows it cannot use, without echoing their contents", () => {
    const m = { name: 0, phone: 1, email: 2 };
    expect(normaliseRow(["", "9825012348", ""], m, "other")).toEqual({ ok: false, error: "name" });
    expect(normaliseRow(["A Person", "", ""], m, "other")).toEqual({
      ok: false,
      error: "noContact",
    });
    expect(normaliseRow(["A Person", "12", ""], m, "other")).toEqual({ ok: false, error: "phone" });
    expect(normaliseRow(["A Person", "", "nope"], m, "other")).toEqual({
      ok: false,
      error: "email",
    });
    expect(normaliseRow(["A 2345 6789 0123", "9825012349", ""], m, "other")).toEqual({
      ok: false,
      error: "aadhaar",
    });
  });
});
