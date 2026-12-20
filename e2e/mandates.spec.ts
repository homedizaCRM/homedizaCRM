import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("developer mandates: progress, block of units, add a mandate", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "admin@sabarmati.example.com");
  await page.goto("/inventory?tab=mandates");
  const row = page.getByTestId("mandate-row").filter({ hasText: "Sabarmati Skyline" });
  await expect(row).toContainText("Exclusive");
  await expect(row).toContainText(/\d+ of 12/);

  await row.getByRole("link", { name: "Sabarmati Skyline" }).click();
  await expect(page.getByRole("heading", { name: "Sabarmati Skyline" })).toBeVisible();
  await expect(page.getByTestId("mandate-sale").first()).toBeVisible();
  await expect(page.getByText("6 units").first()).toBeVisible();

  // Take one flat out of the block.
  await page.getByRole("button", { name: "Choose units" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=checkbox]:checked").first().uncheck();
  await dialog.getByRole("button", { name: "Save block" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("5 units").first()).toBeVisible();

  // Add a mandate for a project without one.
  await page.goto("/inventory?tab=mandates");
  await page.getByRole("button", { name: "Add mandate" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Project").selectOption({ label: "Koteshwar Greens" });
  await form.getByLabel("Starts on").fill("2026-12-01");
  await form.getByLabel("Ends on").fill("2027-11-30");
  await form.getByLabel("Target units").fill("10");
  await form.getByLabel("Rate %").fill("2");
  await form.getByRole("button", { name: "Save mandate" }).click();
  await expect(page).toHaveURL(/\/inventory\/mandates\//);
  await expect(page.getByRole("heading", { name: "Koteshwar Greens" })).toBeVisible();
  await expect(page.getByText("Navkar Buildcon")).toBeVisible();
  expect(problems).toEqual([]);
});

test("sales agents do not see mandates", async ({ page }) => {
  await signInToToday(page, "agent@sabarmati.example.com");
  await page.goto("/inventory");
  await expect(page.getByRole("link", { name: "Mandates" })).toHaveCount(0);
});
