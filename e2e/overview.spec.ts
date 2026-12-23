import { expect, test } from "@playwright/test";
import { signInToToday } from "./helpers";

test("owner sees the whole firm on Overview and jumps to a list", async ({ page }) => {
  await signInToToday(page, "owner@sabarmati.example.com");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Overview" })
    .click();
  await expect(page).toHaveURL(/\/overview$/);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await expect(page.getByTestId("tile-bookings")).toBeVisible();
  await expect(page.getByTestId("overview-pipeline")).toBeVisible();
  await expect(page.getByTestId("owed-referrals")).toBeVisible();
  await expect(page.getByTestId("team-row").first()).toBeVisible();
  await expect(page.getByTestId("overview-hero")).toBeVisible();
  // Hovering the lead-flow chart shows the day's running totals.
  const flow = page.getByTestId("overview-flow").locator("svg[role=img]");
  await flow.hover();
  await expect(page.getByTestId("overview-flow").getByRole("status")).toBeVisible();

  // A warning takes you to the list behind it.
  const waiting = page.getByTestId("warning-waiting");
  if (await waiting.count()) {
    await waiting.click();
    await expect(page).toHaveURL(/\/leads\?view=waiting/);
  }
});

test("an agent has no Overview", async ({ page }) => {
  await signInToToday(page, "agent@sabarmati.example.com");
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Overview" }),
  ).toHaveCount(0);
  await page.goto("/overview");
  await expect(page.getByTestId("overview")).toHaveCount(0);
});
