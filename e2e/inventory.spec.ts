import { expect, test } from "@playwright/test";
import { signIn, signInToToday, watchConsole } from "./helpers";

test("owner browses a project, uploads units and finds a resale flat", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");

  await page.goto("/inventory");
  await page.getByRole("link", { name: "Sabarmati Skyline" }).first().click();
  await page.waitForURL(/\/inventory\/projects\/[0-9a-f-]+$/);
  await expect(page.getByTestId("plan-floor").first()).toBeVisible();
  await expect(page.getByTestId("kpi-sold")).toHaveText("24");

  await page.locator("[data-testid=plan-unit][aria-label*=Available]").first().click();
  await expect(page.getByTestId("unit-sheet")).toContainText("All-in cost");
  await page.keyboard.press("Escape");

  const suffix = String(Date.now()).slice(-4);
  await page.getByRole("button", { name: "Upload units" }).click();
  await page.getByTestId("unit-import-input").setInputFiles({
    name: "units.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `Tower,Unit,Floor,BHK,Carpet sq ft,Price\nE2E,E-${suffix}1,1,3,1500,1.9 Cr\nE2E,E-${suffix}2,1,3,1500,1.95 Cr\n`,
    ),
  });
  await page.getByRole("button", { name: "Check file" }).click();
  await expect(page.getByTestId("unit-import-preview")).toContainText("New towers: E2E");
  await page.getByRole("button", { name: "Add 2 and update 0" }).click();
  await expect(page.getByTestId("import-created")).toHaveText("2");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByRole("tab", { name: /^E2E/ })).toBeVisible();

  await page.getByRole("tab", { name: "Price sheet" }).click();
  await expect(page.getByTestId("price-sheet")).toContainText("Launch price");

  await page.goto("/inventory?tab=units&kind=resale");
  await expect(page.getByRole("button", { name: "B-402" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("an agent holds a unit but cannot edit the project", async ({ page }) => {
  const problems = watchConsole(page);
  await signIn(page, "agent2@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  await page.goto("/inventory");
  await page.locator("a:visible", { hasText: "Visat Heights" }).first().click();
  await page.waitForURL(/\/inventory\/projects\/[0-9a-f-]+$/);
  await expect(page.getByRole("button", { name: "Edit project" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Upload units" })).toHaveCount(0);

  const before = Number(await page.getByTestId("kpi-hold").textContent());
  await page.locator("[data-testid=plan-unit][aria-label*=Available]").first().click();
  await page.getByTestId("unit-sheet").getByRole("button", { name: "Hold", exact: true }).click();
  await page.getByLabel("Why (optional)").fill("Family visiting Sunday");
  await page.getByRole("button", { name: "Hold unit" }).click();
  await expect(page.getByTestId("unit-sheet")).toContainText("Release");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("kpi-hold")).toHaveText(String(before + 1));
  expect(problems).toEqual([]);
});
