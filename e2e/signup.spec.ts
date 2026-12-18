import { expect, test } from "@playwright/test";
import { signIn, signUp, totpFor, waitForEmail } from "./helpers";

test("a new user creates a firm, must set up 2FA, and starts empty", async ({ page }) => {
  const email = `founder.${Date.now()}@example.com`;
  await signUp(page, email, "Meera Patel");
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

test("sign-in rejects a wrong password", async ({ page }) => {
  await signIn(page, "agent@sabarmati.example.com", "not-the-right-password");
  await expect(page.getByText("That email and password don't match")).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("a user resets a forgotten password by email", async ({ page }) => {
  const email = `forgetful.${Date.now()}@example.com`;
  await signUp(page, email, "Kiran Joshi");
  await page.waitForURL((u) => u.pathname === "/onboarding");
  await page.context().clearCookies();

  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.waitForURL((u) => u.pathname === "/forgot-password");
  await page.getByLabel("Work email").fill(email);
  const since = Date.now() - 1000;
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("a reset link is on its way")).toBeVisible();

  const mail = await waitForEmail(email, since, /reset/i);
  const link = mail.text.match(/https?:\/\/\S+/)?.[0];
  expect(link).toBeTruthy();
  await page.goto(link!);
  await page.waitForURL((u) => u.pathname === "/reset-password");
  await page.getByLabel("Password", { exact: true }).fill("my-new-pass-phrase");
  await page.getByLabel("Type it again").fill("my-new-pass-phrase");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("Your password is changed")).toBeVisible();

  await signIn(page, email, "my-new-pass-phrase");
  await page.waitForURL((u) => u.pathname === "/onboarding");
});
