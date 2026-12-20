import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("agent on a phone gets the bottom nav and project cards", async ({ page }) => {
  await signIn(page, "agent2@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  const bottom = page.getByRole("navigation", { name: "Main navigation" }).last();
  for (const label of ["Today", "Leads", "Inventory", "Visits", "More"])
    await expect(bottom.getByRole("link", { name: label })).toBeVisible();
  await bottom.getByRole("link", { name: "Inventory" }).click();
  await page.waitForURL((u) => u.pathname === "/inventory");
  // On a phone, projects show as cards (the desktop table is hidden).
  await expect(page.getByRole("heading", { name: "Visat Heights" })).toBeVisible();
});

test("agent on a phone quick-adds a lead, sees the next step first and opens filters", async ({
  page,
}) => {
  const run = String(Date.now()).slice(-5);
  const name = `Quick Buyer ${run}`;
  await signIn(page, "agent@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  await page.goto("/leads");

  // Pick-list filters stay folded away until asked for.
  await expect(page.getByLabel("Stage")).toBeHidden();
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.getByLabel("Stage")).toBeVisible();

  await page.getByRole("button", { name: "Quick add" }).click();
  const dialog = page.getByRole("dialog", { name: "Quick add a lead" });
  await dialog.getByLabel("Full name").fill(name);
  await dialog.getByLabel("Mobile number").fill(`70008${run}`);
  await dialog.getByLabel("Source").selectOption("walk_in");
  await dialog.getByRole("button", { name: "Save lead" }).click();
  // Consent is required: the server refuses without it.
  await expect(dialog.getByText("Confirm the person agreed to be contacted.")).toBeVisible();
  await dialog.getByLabel("They agreed to be contacted about their enquiry.").check();
  await dialog.getByRole("button", { name: "Save lead" }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  // On a phone the stage and next-task rail comes before the tabs.
  const rail = await page.getByRole("complementary", { name: "Actions" }).boundingBox();
  const tabs = await page.getByRole("tablist").first().boundingBox();
  expect(rail && tabs && rail.y < tabs.y).toBe(true);

  // Back on the list (a client-side tap, within the 30 s browser cache): the new lead is there.
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .last()
    .getByRole("link", { name: "Leads" })
    .click();
  await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
});
