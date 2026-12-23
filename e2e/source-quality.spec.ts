import { expect, test } from "@playwright/test";
import { signInToToday } from "./helpers";

test("owner checks which lead sources book, and downloads the CSV", async ({ page }) => {
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/reports");
  await page.getByRole("link", { name: "Lead sources" }).click();
  await expect(page).toHaveURL(/tab=sources/);
  await expect(page.getByTestId("source-quality")).toBeVisible();
  await page.getByRole("link", { name: "This financial year" }).click();
  await expect(page).toHaveURL(/tab=sources&period=fy/);
  const report = page.getByTestId("source-quality");
  await expect(report).toBeVisible();

  // The seeded referrals booked; the table shows Referral with its code line and ad spend columns.
  const table = page.getByTestId("sources-table");
  await expect(table.getByTestId("source-row").filter({ hasText: "Referral" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Spend per booking" })).toBeVisible();
  await expect(page.getByTestId("source-insights")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByTestId("sources-download").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^lead-sources-.*\.csv$/);
});

test("an agent without Reports access can't open it", async ({ page }) => {
  await signInToToday(page, "agent@sabarmati.example.com");
  await page.goto("/reports?tab=sources");
  await expect(page.getByTestId("source-quality")).toHaveCount(0);
});
