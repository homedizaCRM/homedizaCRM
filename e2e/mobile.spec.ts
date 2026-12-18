import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("agent on a phone gets the bottom nav and project cards", async ({ page }) => {
  await signIn(page, "agent2@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  const bottom = page.getByRole("navigation", { name: "Main navigation" }).last();
  for (const label of ["Today", "Leads", "Inventory", "Visits", "More"])
    await expect(bottom.getByRole("link", { name: label })).toBeVisible();
  await bottom.getByRole("link", { name: "Inventory" }).click();
  await expect(page.getByText("Visat Heights").first()).toBeVisible();
});
