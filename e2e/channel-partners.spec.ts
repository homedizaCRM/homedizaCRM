import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("a channel partner sees their buyers and payouts, and registers a new buyer", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "partner@sabarmati.example.com");
  await expect(page.getByRole("heading", { name: "Your buyers" })).toBeVisible();
  const rohan = page
    .getByTestId("partner-buyer")
    .filter({ visible: true })
    .filter({ hasText: "Rohan Kapoor" });
  await expect(rohan).toContainText("Booked");
  await expect(
    page.getByTestId("partner-buyer").filter({ visible: true }).filter({ hasText: "Sneha Pandya" }),
  ).toContainText("Protection ended");
  await expect(
    page.getByTestId("partner-payout").filter({ hasText: "Rohan Kapoor" }),
  ).toContainText("Due");
  // Partners never see bookings or settings.
  await expect(page.getByRole("link", { name: "Bookings" })).toHaveCount(0);

  const run = String(Date.now()).slice(-5);
  await page.getByRole("link", { name: "Register a buyer" }).click();
  await page.getByLabel("Full name").fill(`Partner Buyer ${run}`);
  await page.getByLabel("Mobile number").fill(`70007${run}`);
  await page.getByLabel("I confirm this person agreed").check();
  await page.getByRole("button", { name: "Save lead" }).click();
  await page.waitForURL(/\/leads$/);
  await page.goto("/today");
  await expect(
    page
      .getByTestId("partner-buyer")
      .filter({ visible: true })
      .filter({ hasText: `Partner Buyer ${run}` }),
  ).toContainText("Protected");
  expect(problems).toEqual([]);
});

test("accounts pays a partner's payout", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "accounts@sabarmati.example.com");
  await page.goto("/bookings?tab=payouts");
  const row = page
    .getByTestId("payout-row")
    .filter({ visible: true })
    .filter({ hasText: "Vikram Brokers" });
  await expect(row).toContainText("Due");
  await row.getByRole("button", { name: /^Mark paid: Vikram Brokers/ }).click();
  const dialog = page.getByRole("dialog", { name: "Mark payout paid" });
  await dialog.getByLabel("UTR or cheque no. (optional)").fill("UTR2026122001");
  await dialog.getByRole("button", { name: "Mark paid" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("Paid");
  await expect(row).toContainText("UTR2026122001");
  // Accounts pays but does not change partner terms.
  await expect(row.getByRole("button", { name: /Change rate/ })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("the admin sets up a partner and releases a buyer", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "admin@sabarmati.example.com");
  await page.goto("/settings/partners");
  const partner = page
    .getByTestId("channel-partner")
    .filter({ visible: true })
    .filter({ hasText: "Vikram Brokers" });
  await partner.getByRole("button", { name: "Edit details for Vikram Brokers" }).click();
  const dialog = page.getByRole("dialog", { name: "Partner details" });
  await dialog.getByLabel("Payout (% of agreement value)").fill("1.5");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(partner).toContainText("1.5%");

  await page.goto("/leads");
  await page.getByRole("link", { name: "Meera Iyer" }).first().click();
  const note = page.getByTestId("lead-registration");
  await expect(note).toContainText("Registered by Vikram Brokers");
  await expect(note).toContainText("Protected");
  await note.getByRole("button", { name: "Release" }).click();
  const release = page.getByRole("dialog", { name: "Release this buyer from the partner?" });
  await release.getByLabel("Reason").fill("Buyer came to us directly first");
  await release.getByRole("button", { name: "Release buyer" }).click();
  await expect(release).toBeHidden();
  await expect(note).toContainText("Released");
  await expect(note).toContainText("Buyer came to us directly first");
  expect(problems).toEqual([]);
});
