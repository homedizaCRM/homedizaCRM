import { expect, test } from "@playwright/test";
import { signIn, totpFor } from "./helpers";

test("a new user creates a firm, must set up 2FA, and starts empty", async ({ page }) => {
  const email = `founder.${Date.now()}@example.com`;
  await signIn(page, email);
  await page.waitForURL((u) => u.pathname === "/onboarding");
  await page.getByLabel("Firm name").fill("Navrang Estates");
  await page.getByLabel("City").fill("Ahmedabad");
  await page.getByRole("button", { name: "Create firm" }).click();

  await page.waitForURL((u) => u.pathname === "/mfa");
  await page.getByRole("button", { name: "Set up authenticator" }).click();
  const secret = (await page.getByTestId("totp-secret").textContent())!.trim();
  await page.getByLabel("Enter the 6-digit code from the app").fill(await totpFor(secret));
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByTestId("backup-codes").getByRole("listitem")).toHaveCount(8);
  await page.getByRole("button", { name: "I've saved them" }).click();

  await page.waitForURL((u) => u.pathname === "/today");
  await page.goto("/inventory");
  // Tenant isolation in the UI: the seeded firm's projects are not visible here.
  await expect(page.getByText("No projects yet")).toBeVisible();
  await expect(page.getByText("Sabarmati Skyline")).toHaveCount(0);
});

test("unauthenticated users are sent to sign in", async ({ page }) => {
  await page.goto("/settings/members");
  await expect(page).toHaveURL(/\/sign-in/);
});
