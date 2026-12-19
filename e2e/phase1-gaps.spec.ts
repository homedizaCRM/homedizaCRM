import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4 sample receipt"),
});

test("an admin confirms a tentative booking, attaches a receipt and an allotment letter", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "admin@sabarmati.example.com");
  await page.goto("/bookings?stage=tentative");
  await page.getByRole("link", { name: "Priya Soni" }).first().click();
  await page.waitForURL(/\/bookings\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/Tentative: the unit is held/)).toBeVisible();

  // Receipt on the token payment line.
  await page
    .locator('[data-testid^="receipt-input-"]')
    .first()
    .setInputFiles(pdf("Cheque 0193.pdf"));
  const receipt = page.getByRole("link", { name: "Cheque 0193.pdf" });
  await expect(receipt).toBeVisible();
  const res = await page.request.get((await receipt.getAttribute("href"))!);
  expect(res.status()).toBe(200);
  expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");

  // The firm's own file field on bookings.
  await page.getByTestId("cf-file-booking-allotment_letter").setInputFiles(pdf("Allotment.pdf"));
  await expect(page.getByRole("link", { name: "Allotment.pdf" })).toBeVisible();

  await page.getByRole("button", { name: "Move to Confirmed" }).click();
  await expect(page.getByText(/Tentative: the unit is held/)).toBeHidden();
  await expect(page.getByRole("button", { name: "Move to Tentative" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("the 'Visit done, no feedback' smart list finds visits without notes", async ({ page }) => {
  await signInToToday(page, "admin@sabarmati.example.com");
  await page.goto("/leads");
  await page.getByRole("button", { name: "Visit done, no feedback", exact: true }).click();
  await page.waitForURL(/list=/);
  await expect(page.getByRole("link", { name: "Manish Agarwal" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Neel Pandya" })).toHaveCount(0);
});
