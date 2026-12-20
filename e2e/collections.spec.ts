import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("accounts chase an overdue brokerage invoice, mark TDS and download the statement", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "accounts@sabarmati.example.com");
  await page.goto("/bookings?tab=collections");

  const parties = page.getByTestId("collections-parties");
  await expect(parties.getByText("Riverfront Developers").first()).toBeVisible();
  await expect(page.getByTestId("ageing")).toContainText("1–30 days late");

  // The seeded invoice is part paid and late; add a follow-up note from the list.
  const row = page
    .getByTestId("collections-invoice")
    .filter({ hasText: /SR\/\d{4}-\d{2}\/0001/ })
    .first();
  await expect(row).toContainText("days late");
  await expect(row).toContainText("director for signing");
  await row.getByRole("button", { name: /Add follow-up on/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What was said").fill("Cheque ready, courier on Monday.");
  await dialog.getByRole("button", { name: "Save follow-up" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("Cheque ready, courier on Monday.");

  // TDS certificate received.
  const tds = page.getByTestId("collections-tds");
  await tds.getByRole("button", { name: /Form 16A received for/ }).click();
  await expect(tds).toContainText("All TDS certificates are in.");

  // Not billed yet lists confirmed bookings whose brokerage is not on an invoice.
  await expect(page.getByTestId("collections-unbilled")).toContainText("Riverfront Developers");

  // Statement of account and the CA export.
  const href = await parties
    .getByRole("link", { name: /Statement of account for Riverfront Developers/ })
    .first()
    .getAttribute("href");
  const pdf = await page.request.get(href!);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  const csv = await page.request.get("/api/collections/export");
  expect(csv.status()).toBe(200);
  const text = await csv.text();
  expect(text).toContain("Brokerage collections");
  expect(text).toContain("Riverfront Developers");
  expect(text).toContain("Exported by Hetal Joshi");

  // The invoice page shows the notes.
  await row.getByRole("link").first().click();
  const notes = page.getByTestId("invoice-followups");
  await expect(notes).toContainText("Cheque ready, courier on Monday.");
  await expect(notes).toContainText("Hetal Joshi");
  await expect(page.getByText(/Form 16A received/)).toBeVisible();
  expect(problems).toEqual([]);
});
