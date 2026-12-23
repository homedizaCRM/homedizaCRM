import { expect, test } from "@playwright/test";
import { signIn, signInToToday, watchConsole } from "./helpers";

/** Ten-digit Indian mobile numbers unique to this run, so re-runs never collide. */
const run = String(Date.now()).slice(-5);
const mobile = (n: number) => `70001${run.slice(0, 3)}${String(n).padStart(2, "0")}`;

test("owner adds a lead, works it, and imports a CSV", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");

  await page.goto("/leads/new");
  await page.getByLabel("Full name").fill(`E2E Buyer ${run}`);
  await page.getByLabel("Mobile number").fill(mobile(1));
  await page.getByLabel("Budget up to").fill("90 L");
  await page.getByRole("button", { name: "3 BHK" }).click();
  await page.getByLabel("I confirm this person agreed").check();
  await page.getByRole("button", { name: "Save lead" }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1, name: `E2E Buyer ${run}` })).toBeVisible();

  await page.getByRole("tab", { name: "Activity" }).click();
  await page.getByLabel("Add note").fill("Wants a park-facing flat.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText("Wants a park-facing flat.")).toBeVisible();
  await page.getByLabel("Stage").selectOption({ label: "Contacted" });
  await expect(page.getByText("Stage: New → Contacted")).toBeVisible();

  await page.goto(`/leads?q=${encodeURIComponent(`E2E Buyer ${run}`)}`);
  await expect(page.getByRole("link", { name: `E2E Buyer ${run}`, exact: true })).toBeVisible();

  const csv = [
    "Name,Mobile,Budget,BHK",
    `Import One ${run},${mobile(2)},85 L,3`,
    `Import Two ${run},${mobile(3)},1.2 Cr,4`,
    "Bad Row,123,,",
  ].join("\n");
  await page.goto("/leads/import");
  // The file input only reacts once the page's script has loaded.
  await page.waitForLoadState("networkidle");
  await page.getByTestId("import-input").setInputFiles({
    name: "leads.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.waitForURL(/\/leads\/import\/[0-9a-f-]+$/);
  await page.getByRole("button", { name: "Check rows" }).click();
  await expect(page.getByText("Here's what will happen")).toBeVisible();
  await expect(page.getByTestId("count-new")).toContainText("2");
  await expect(page.getByTestId("count-invalid")).toContainText("1");
  await page.getByLabel("I confirm these people agreed").check();
  await page.getByRole("button", { name: /^Import \d/ }).click();
  await expect(page.getByText("Import finished")).toBeVisible({ timeout: 60_000 });

  await page.goto(`/leads?q=${encodeURIComponent(`Import One ${run}`)}`);
  await expect(page.getByRole("link", { name: `Import One ${run}`, exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test("a telecaller sees only their own leads, with masked phones", async ({ page }) => {
  await signIn(page, "telecaller@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  await page.goto("/leads");
  const body = page.locator("tbody");
  await expect(body.getByRole("link", { name: "Farah Qureshi" })).toBeVisible();
  await expect(body.getByRole("link", { name: "Rohan Bhatt" })).toHaveCount(0);
  await expect(body).toContainText("XXXXXX");
  await expect(body).not.toContainText("7000000106");
});
