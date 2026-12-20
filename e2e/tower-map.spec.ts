import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("tower map: all towers, filter, fit a lead, share flats, availability PDF and book a flat", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "admin@sabarmati.example.com");
  await page.goto("/inventory");
  await page
    .getByRole("link", { name: /Sabarmati Skyline/ })
    .first()
    .click();
  await expect(page.getByTestId("plan-unit").first()).toBeVisible();

  await page.getByRole("tab", { name: "All towers" }).click();
  await expect(page.getByRole("columnheader", { name: "B", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "A56" }).click();

  await page.getByRole("button", { name: "4 BHK", exact: true }).click();
  await expect(page.locator("[data-testid=plan-unit][data-dim]").first()).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator("[data-testid=plan-unit][data-dim]")).toHaveCount(0);

  const pdf = await page.getByRole("link", { name: /Availability chart PDF/ }).getAttribute("href");
  const res = await page.request.get(pdf!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("application/pdf");

  await page.getByRole("button", { name: "Fit a lead" }).click();
  const pick = page.getByRole("dialog", { name: "Which flats suit a lead?" });
  await pick.getByPlaceholder("Search leads by name or phone").fill("Rohan");
  await pick.getByRole("button", { name: /Rohan Bhatt/ }).click();
  await expect(page.getByTestId("fit-banner")).toContainText("Rohan Bhatt");

  await page.getByRole("button", { name: "Select flats" }).click();
  const fits = page.locator("[data-testid=plan-unit][data-fit]");
  await fits.nth(0).click();
  await fits.nth(1).click();
  await expect(page.getByTestId("selection-bar")).toContainText("2 flats selected");
  await page.getByRole("button", { name: "Share with Rohan Bhatt" }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  await expect(page.getByTestId("share-url")).toContainText("/s/");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.locator("[data-testid=plan-unit]").filter({ hasText: "A-1401" }).click();
  await page.getByRole("link", { name: "Book this flat" }).click();
  const booking = page.getByRole("dialog", { name: "Record a booking" });
  await expect(booking.getByLabel("Unit")).not.toHaveValue("");
  expect(problems).toEqual([]);
});
