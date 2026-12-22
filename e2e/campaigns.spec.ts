import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("a manager sends an email campaign; accounts record ad spend; a bad stop link is explained", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "manager@sabarmati.example.com");
  await page.getByRole("link", { name: "Campaigns" }).first().click();
  await page.waitForURL(/\/campaigns/);
  // The sample WhatsApp campaign is listed.
  await expect(
    page.getByTestId("campaign-row").filter({ hasText: "Skyline brochure" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "New campaign" }).first().click();
  await page.waitForURL(/\/campaigns\/new/);
  await page.getByLabel("Campaign name").fill("Weekend open house");
  await page.getByText("Email", { exact: true }).click();
  await page.getByLabel("Leads").selectOption("all");
  const reach = page.getByTestId("campaign-reach");
  await expect(reach).toContainText(/will get it|No one can get it/);
  await expect(reach).toContainText(/match your filters/);
  await page.getByLabel("Subject").fill("{{first_name}}, open house this weekend");
  await page
    .getByLabel("Email", { exact: true })
    .fill("Hello {{first_name}}, come see the show flat.");
  await page.getByRole("button", { name: "Send…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Send to/ }).click();
  await page.waitForURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Weekend open house" })).toBeVisible();
  await expect(page.getByTestId("campaign-counts")).toContainText("On the list");
  expect(problems).toEqual([]);

  // Accounts see ad spend only (no campaigns), and can add a month's spend.
  const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
  const ctx = await browser.newContext({ baseURL, locale, timezoneId, viewport, userAgent });
  const acc = await ctx.newPage();
  await signInToToday(acc, "accounts@sabarmati.example.com");
  await acc.goto("/campaigns");
  await expect(acc.getByRole("heading", { name: "Ad spend", exact: true })).toBeVisible();
  await expect(acc.getByRole("link", { name: "New campaign" })).toHaveCount(0);
  await acc.getByRole("button", { name: "Add spend" }).click();
  const sd = acc.getByRole("dialog");
  await sd.getByLabel("Source").selectOption("website");
  await sd.getByLabel("Amount (₹)").fill("12000");
  await sd.getByRole("button", { name: "Save" }).click();
  await expect(sd).toBeHidden();
  await expect(acc.getByTestId("spend-row").filter({ hasText: "Website" })).toContainText(
    "₹12,000",
  );
  await ctx.close();

  // The public stop-emails page needs no sign-in and explains a broken link.
  const guest = await browser.newContext({ baseURL, locale, timezoneId, viewport, userAgent });
  const g = await guest.newPage();
  await g.goto("/u/not-a-real-link-0000000000000000000000000000000000");
  await expect(g.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();
  await guest.close();
});
