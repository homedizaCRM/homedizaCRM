import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("referrals: a buyer's link brings a friend, and Accounts pays the reward", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
  await signInToToday(page, "owner@sabarmati.example.com");

  // Leads → Referrals: Kiran Chauhan referred three friends; two booked.
  await page.goto("/leads");
  await page.getByTestId("leads-referrals").click();
  await expect(page.getByRole("heading", { name: "Referrals", level: 1 })).toBeVisible();
  const kiran = page.getByTestId("referrer-row").filter({ hasText: "Kiran Chauhan" });
  await expect(kiran).toContainText("3");
  await expect(
    page.getByTestId("referral-reward").filter({ hasText: "Meera Kapadia" }),
  ).toContainText("To pay");

  // Kiran's lead shows the code and the private link.
  await kiran.getByRole("link", { name: "Kiran Chauhan" }).click();
  const card = page.getByTestId("lead-referral");
  await expect(card.getByTestId("referral-code")).toHaveText(/^[A-Z2-9]{6}$/);
  const url = await card.getByTestId("referral-url").inputValue();
  await expect(card.getByRole("link", { name: "Share on WhatsApp" })).toBeVisible();

  // A friend opens the link (no sign-in) and leaves their number.
  const guest = await browser.newContext({ baseURL, locale, timezoneId, viewport, userAgent });
  const g = await guest.newPage();
  const guestProblems = watchConsole(g);
  await g.goto(new URL(url).pathname);
  await expect(g.getByRole("heading", { level: 1 })).toContainText("Kiran thinks you'll love");
  await g.getByLabel("Your name").fill("Tara Desai");
  await g.getByLabel("Mobile number").fill("7000000631");
  await g.getByLabel(/may contact me about homes/).check();
  await g.getByRole("button", { name: "Send" }).click();
  await expect(g.getByTestId("referral-sent")).toBeVisible();
  // A broken link explains itself.
  await g.goto("/r/not-a-real-link-0000000000000000000000000000000000");
  await expect(g.getByRole("heading", { level: 1 })).toContainText("no longer works");
  expect(guestProblems).toEqual([]);
  await guest.close();

  // The friend is a new lead tied to Kiran.
  await page.goto("/leads/referrals");
  const tara = page.getByTestId("referred-friend").filter({ hasText: "Tara Desai" });
  await expect(tara).toContainText("Referred by Kiran Chauhan");
  await tara.getByRole("link", { name: "Tara Desai" }).click();
  await expect(page.getByTestId("referred-by")).toContainText("Referred by Kiran Chauhan");

  // Accounts finds the rewards from Bookings and marks Meera's paid.
  const ctx = await browser.newContext({ baseURL, locale, timezoneId, viewport, userAgent });
  const acc = await ctx.newPage();
  await signInToToday(acc, "accounts@sabarmati.example.com");
  await acc.goto("/bookings");
  await acc.getByTestId("bookings-referral-rewards").click();
  const meera = acc.getByTestId("referral-reward").filter({ hasText: "Meera Kapadia" });
  await meera.getByTestId("reward-pay").click();
  await meera.getByLabel("Reference (optional)").fill("UPI 88213");
  await meera.getByTestId("reward-pay-save").click();
  await expect(meera).toContainText("Paid");
  await expect(meera).toContainText("UPI 88213");
  await ctx.close();
  expect(problems).toEqual([]);
});
