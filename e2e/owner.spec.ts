import { expect, test } from "@playwright/test";
import { signInToToday, signUp, waitForEmail, watchConsole } from "./helpers";

test.describe("owner", () => {
  test("signs in with email and password (no code while 2FA is parked) and sees the firm", async ({
    page,
  }) => {
    const problems = watchConsole(page);
    // The real sign-in form (other tests reuse sessions).
    await signInToToday(page, "owner@sabarmati.example.com", { fresh: true });

    await expect(page.getByRole("heading", { level: 1, name: /Kavya/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Projects you sell" })).toBeVisible();
    await expect(page.getByText("Chandkheda Central").first()).toBeVisible();

    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Inventory" })
      .click();
    await expect(page).toHaveURL(/\/inventory/);
    const table = page.getByRole("table");
    await expect(table.getByText("Sabarmati Skyline")).toBeVisible();
    await expect(table.getByText("₹1.83 – 2.64 Cr")).toBeVisible();
    await expect(table.getByText("Koteshwar Greens")).toBeVisible();
    await expect(table.getByText("Chandkheda Central")).toBeVisible();

    await page.getByRole("link", { name: "Sabarmati Skyline" }).click();
    await expect(page.getByText("PR/GJ/AHMEDABAD/AUDA/RAA11842/2025")).toBeVisible();

    await page.goto("/settings/audit");
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
    await expect(page.getByText("auth.sign_in").first()).toBeVisible();

    expect(problems).toEqual([]);
  });
});

test("owner invites a member who accepts and lands in the firm", async ({ page, browser }) => {
  await signInToToday(page, "admin@sabarmati.example.com");
  await page.goto("/settings/members");
  await expect(page.getByRole("cell", { name: /^Arjun Desai agent@/ })).toBeVisible();

  const invitee = `e2e.agent.${Date.now()}@example.com`;
  await page.getByRole("button", { name: "Invite someone" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email").fill(invitee);
  await dialog.getByLabel("Role").selectOption("sales_agent");
  const since = Date.now() - 1000;
  await dialog.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText("Pending invites")).toBeVisible();

  const mail = await waitForEmail(invitee, since, /invite/i);
  const link = mail.text.match(/https?:\/\/\S+\/invite\/\S+/)?.[0];
  expect(link).toBeTruthy();

  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await signUp(p2, invitee, "New Agent");
  await p2.waitForURL((u) => u.pathname === "/onboarding");
  await p2.goto(new URL(link!).pathname);
  await expect(p2.getByText("Join Sabarmati Realty")).toBeVisible();
  await p2.getByRole("button", { name: "Accept invite" }).click();
  await p2.waitForURL((u) => u.pathname === "/today");
  // A sales agent does not get Settings in the navigation.
  await expect(
    p2.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Settings" }),
  ).toHaveCount(0);
  await p2.goto("/settings/roles");
  await expect(
    p2.getByRole("heading", { name: "You don't have access to this page" }),
  ).toBeVisible();
  await ctx.close();

  // The invitee is now a member, shown as a Sales Agent.
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: invitee });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Sales Agent");
});
