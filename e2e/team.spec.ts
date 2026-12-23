import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("a manager sets a target, accounts approve and pay incentives, the agent sees their month", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "manager@sabarmati.example.com");
  await page.getByRole("link", { name: "Team" }).first().click();
  await page.waitForURL(/\/team/);
  await expect(page.getByTestId("team-hero")).toContainText("Team booking value");
  const pooja = page.getByTestId("team-row").filter({ hasText: "Pooja Trivedi" });
  await expect(pooja).toContainText("0 of 1");
  await pooja.getByRole("button", { name: "Set target for Pooja Trivedi" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Bookings").fill("3");
  await dialog.getByRole("button", { name: "Save target" }).click();
  await expect(dialog).toBeHidden();
  await expect(pooja).toContainText("0 of 3");
  // Managers don't see other people's incentives.
  await expect(page.getByTestId("team-row").filter({ hasText: "Arjun Desai" })).not.toContainText(
    "Incentive",
  );
  expect(problems).toEqual([]);

  const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
  // Accounts approve this month's incentives and pay one.
  const ctx = await browser.newContext({ baseURL, locale, timezoneId, viewport, userAgent });
  const acc = await ctx.newPage();
  await signInToToday(acc, "accounts@sabarmati.example.com");
  await acc.goto("/team?tab=incentives");
  await expect(acc.getByTestId("incentive-plan")).toBeVisible();
  const list = acc.getByTestId("incentive-list");
  await expect(list.getByTestId("incentive-row")).toHaveCount(3);
  await acc.getByRole("button", { name: /Approve all 3 waiting/ }).click();
  await expect(list.getByText("Approved")).toHaveCount(3);
  await acc.getByRole("button", { name: "Mark Arjun Desai's incentive paid" }).click();
  const pay = acc.getByRole("dialog");
  await pay.getByLabel("Reference").fill("Salary Dec");
  await pay.getByRole("button", { name: "Mark paid" }).click();
  await expect(pay).toBeHidden();
  const arjun = list.getByTestId("incentive-row").filter({ hasText: "Arjun Desai" });
  await expect(arjun).toContainText("Paid");
  await expect(arjun).toContainText("Salary Dec");
  await ctx.close();

  // The agent sees their own month on Today.
  const ctx2 = await browser.newContext({ baseURL, locale, timezoneId, viewport, userAgent });
  const ag = await ctx2.newPage();
  await signInToToday(ag, "agent2@sabarmati.example.com");
  // M41: their month sits inside Today's headline band.
  await expect(ag.getByTestId("today-hero").getByTestId("my-month")).toBeVisible();
  const month = ag.getByTestId("my-month");
  await expect(month).toContainText("0 of 3");
  await ctx2.close();
});
