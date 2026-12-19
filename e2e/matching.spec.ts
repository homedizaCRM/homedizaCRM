import { expect, test } from "@playwright/test";
import { signIn, watchConsole } from "./helpers";

test("an agent shares matching homes and the buyer opens the page", async ({ page, browser }) => {
  const problems = watchConsole(page);
  await signIn(page, "agent@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  await page.goto("/leads");
  await page.getByRole("link", { name: "Manish Agarwal" }).first().click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);
  await page.getByRole("tab", { name: "Matches" }).click();
  const cards = page.getByTestId("match-card");
  await expect(cards.first()).toBeVisible();
  await expect(cards.first()).toContainText("3 BHK as asked");

  await cards.nth(0).getByRole("checkbox").check();
  await cards.nth(1).getByRole("checkbox").check();
  await expect(page.getByText("2 homes picked")).toBeVisible();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByLabel("Note for the buyer (optional)").fill("Both close to the metro.");
  await page.getByRole("button", { name: "Create link" }).click();
  const url = (await page.getByTestId("share-url").textContent())!.trim();
  expect(url).toMatch(/\/s\/[0-9a-f-]{36}\.[\w-]{20,40}$/);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("share-links")).toContainText("2 homes");

  // The buyer's page: no sign-in, no buyer details.
  const buyer = await browser.newPage();
  const path = new URL(url).pathname;
  await buyer.goto(path);
  await expect(buyer.getByRole("heading", { name: "Homes picked for you" })).toBeVisible();
  await expect(buyer.getByTestId("share-unit")).toHaveCount(2);
  await expect(buyer.getByText("Both close to the metro.")).toBeVisible();
  await expect(buyer.getByText("Manish")).toHaveCount(0);

  // Stopping the link takes the page down.
  await page.reload();
  await page.getByRole("tab", { name: "Matches" }).click();
  await page.getByTestId("share-links").getByRole("button", { name: "Stop link" }).first().click();
  await expect(page.getByTestId("share-links")).toContainText("Stopped");
  await buyer.reload();
  await expect(buyer.getByRole("heading", { name: "Link not available" })).toBeVisible();
  await buyer.close();
  expect(problems).toEqual([]);
});

test("a unit lists the buyers who fit it", async ({ page }) => {
  await signIn(page, "agent@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  await page.goto("/inventory");
  await page.getByRole("link", { name: "Visat Heights" }).first().click();
  await page.waitForURL(/\/inventory\/projects\//);
  await page
    .locator("[data-testid=plan-unit][aria-label*='3 BHK'][aria-label*=Available]")
    .first()
    .click();
  await page.getByRole("link", { name: "Matching buyers" }).click();
  await page.waitForURL(/\/inventory\/units\//);
  await expect(page.getByTestId("buyer-card").first()).toContainText("Manish Agarwal");
});
