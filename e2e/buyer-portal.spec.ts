import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("staff copy a buyer link and the buyer opens their page with their mobile digits", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "accounts@sabarmati.example.com");
  await page.goto("/bookings");
  await page.getByRole("link", { name: "Kiran Chauhan" }).filter({ visible: true }).first().click();
  const panel = page.getByTestId("buyer-link-panel");
  await expect(panel).toContainText("Sign-in: Last 4 digits of their mobile");
  const url = await panel.getByRole("textbox", { name: "Buyer link" }).inputValue();
  expect(url).toMatch(/\/b\/[0-9a-f-]{36}\.[\w-]{32}$/);
  expect(problems).toEqual([]);

  // The buyer: a fresh browser with no CRM session.
  const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
  const buyer = await browser.newPage({ baseURL, locale, timezoneId, viewport, userAgent });
  const buyerProblems = watchConsole(buyer);
  await buyer.goto(new URL(url).pathname);
  await expect(buyer.getByRole("heading", { name: "Confirm it is you" })).toBeVisible();
  // Nothing about the booking shows before the check.
  await expect(buyer.getByText("Payment schedule")).toHaveCount(0);
  await buyer.getByLabel("Last 4 digits").fill("1111");
  await buyer.getByRole("button", { name: "Open my page" }).click();
  await expect(buyer.getByText("That did not match. Please try again.")).toBeVisible();
  await buyer.getByLabel("Last 4 digits").fill("0108");
  await buyer.getByRole("button", { name: "Open my page" }).click();
  await expect(buyer.getByRole("heading", { name: "Hello, Kiran Chauhan" })).toBeVisible();
  const payments = buyer.getByTestId("buyer-payments");
  await expect(payments).toContainText("Payment schedule");
  await expect(payments).toContainText("Paid");
  await expect(buyer.getByText(/commission/i)).toHaveCount(0);
  // The session cookie is HttpOnly and only sent to /b/...
  const cookie = (await buyer.context().cookies()).find((c) => c.name.endsWith("hdz.buyer"));
  expect(cookie).toMatchObject({ httpOnly: true, path: "/b", sameSite: "Lax" });

  await buyer.getByRole("button", { name: "Sign out" }).click();
  await expect(buyer.getByRole("heading", { name: "Confirm it is you" })).toBeVisible();
  expect(buyerProblems).toEqual([]);
  await buyer.close();
});
