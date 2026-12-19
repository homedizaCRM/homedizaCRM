import { expect, test } from "@playwright/test";
import { signIn, signInToToday, signUp, watchConsole } from "./helpers";

test("a new firm starts a 14-day trial, pays (test mode) and downloads its GST invoice", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signUp(page, `billing.${Date.now()}@example.com`, "Rhea Desai");
  await page.waitForURL((u) => u.pathname === "/onboarding");
  await page.getByLabel("Firm name").fill("Kankaria Homes");
  await page.getByLabel("City").fill("Ahmedabad");
  await page.getByRole("button", { name: "Create firm" }).click();
  await page.waitForURL((u) => u.pathname === "/today");

  await page.goto("/settings");
  await page.getByRole("link", { name: "Billing" }).click();
  await page.waitForURL((u) => u.pathname === "/settings/billing");
  await expect(page.getByText("Free trial", { exact: true })).toBeVisible();
  await expect(page.getByText(/days left/)).toBeVisible();
  await expect(page.getByText("No invoices yet")).toBeVisible();

  await page.getByRole("button", { name: "Pay now (starts after trial)" }).click();
  await expect(page.getByText(/Payment received\. Invoice HDZ\//)).toBeVisible();
  await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
  const link = page.getByRole("link", { name: "PDF" }).first();
  const href = await link.getAttribute("href");
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("application/pdf");
  expect(problems).toEqual([]);
});

test("the sample firm's owner sees its paid plan; an agent cannot open billing", async ({
  page,
}) => {
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/settings/billing");
  await expect(page.getByRole("heading", { name: "Plan and billing" })).toBeVisible();
  await expect(page.getByText(/Paid up\. Renews on/)).toBeVisible();
  await expect(page.getByText(/^HDZ\//).first()).toBeVisible();

  await page.context().clearCookies();
  await signInToToday(page, "agent@sabarmati.example.com");
  await page.goto("/settings/billing");
  await expect(page.getByText("Page not found")).toBeVisible();
});

test("only Homediza staff can open the platform view", async ({ page }) => {
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/platform");
  await expect(page.getByText("Page not found")).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, "ops@homediza.example.com");
  await page.waitForURL((u) => u.pathname === "/onboarding");
  await page.goto("/platform");
  await expect(page.getByRole("heading", { name: "All firms" })).toBeVisible();
  await expect(page.getByText("Sabarmati Realty").first()).toBeVisible();
});
