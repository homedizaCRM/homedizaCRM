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

  // M21: reminders are on for the firm; staff send one by hand and download the statement.
  const reminders = page.getByTestId("booking-reminders");
  await expect(reminders).toContainText("On");
  await expect(reminders.getByTestId("reminder-history").getByRole("listitem")).toHaveCount(1);
  await reminders.getByRole("button", { name: "Send reminder now" }).click();
  await expect(reminders.getByText(/Reminder sent\.|Nothing was sent/).first()).toBeVisible();
  await expect(reminders.getByTestId("reminder-history").getByRole("listitem")).toHaveCount(2);
  await expect(reminders).toContainText("Sent by hand by Hetal Joshi");
  const statement = await page.request.get(
    (await reminders.getByRole("link", { name: "Payment statement (PDF)" }).getAttribute("href"))!,
  );
  expect(statement.headers()["content-type"]).toBe("application/pdf");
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
  const pdf = await buyer.request.get(
    (await buyer.getByRole("link", { name: "Download statement (PDF)" }).getAttribute("href"))!,
  );
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  // The session cookie is HttpOnly and only sent to /b/...
  const cookie = (await buyer.context().cookies()).find((c) => c.name.endsWith("hdz.buyer"));
  expect(cookie).toMatchObject({ httpOnly: true, path: "/b", sameSite: "Lax" });

  await buyer.getByRole("button", { name: "Sign out" }).click();
  await expect(buyer.getByRole("heading", { name: "Confirm it is you" })).toBeVisible();
  expect(buyerProblems).toEqual([]);
  await buyer.close();
});
