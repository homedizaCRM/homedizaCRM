import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("home loan files: a manager starts one, the agent ticks documents and moves it on, accounts record the bank's fee", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
  const opts = { baseURL, locale, timezoneId, viewport, userAgent };

  // Manager: start a loan file on Priya's booking.
  await signInToToday(page, "manager@sabarmati.example.com");
  await page.goto("/bookings");
  await page.getByRole("link", { name: "Priya Soni" }).first().click();
  const card = page.getByTestId("home-loan");
  await card.getByRole("button", { name: "Start loan file" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Bank or lender").fill("ICICI Bank");
  await d.getByLabel("Applied for (₹)").fill("30 L");
  await d.getByLabel("Interest rate (%)").fill("8.75");
  await d.getByLabel("Tenure (years)").fill("20");
  await d.getByRole("button", { name: "Start loan file" }).click();
  await expect(d).toBeHidden();
  await expect(card).toContainText("ICICI Bank");
  await expect(card).toContainText("Collecting documents");
  await expect(card).toContainText("Documents (0 of 10 received)");
  await expect(card).toContainText("EMI about");
  expect(problems).toEqual([]);

  // Agent: Rohan's file (their booking) — tick salary slips, then mark it applied.
  const a = await browser.newContext(opts);
  const ap = await a.newPage();
  await signInToToday(ap, "agent@sabarmati.example.com");
  await ap.goto("/bookings?tab=loans");
  // Agents see their own and their team's bookings, like leads.
  await expect(ap.getByTestId("loan-row").filter({ hasText: "Rohan Kapoor" })).toBeVisible();
  await ap.getByRole("link", { name: "Rohan Kapoor" }).first().click();
  const rc = ap.getByTestId("home-loan");
  await expect(rc).toContainText("Documents (4 of 10 received)");
  await rc.getByRole("button", { name: /Salary slips/ }).click();
  await expect(rc).toContainText("Documents (5 of 10 received)");
  await rc.getByRole("button", { name: "Update" }).click();
  const ad = ap.getByRole("dialog");
  await ad.getByLabel("Stage").selectOption("applied");
  await ad.getByRole("button", { name: "Save" }).click();
  await expect(ad).toBeHidden();
  await expect(rc.getByRole("listitem").filter({ hasText: "Applied" }).first()).toHaveAttribute(
    "aria-current",
    "step",
  );
  // A sanctioned stage needs the sanctioned amount.
  await rc.getByRole("button", { name: "Update" }).click();
  await ad.getByLabel("Stage").selectOption("sanctioned");
  await ad.getByRole("button", { name: "Save" }).click();
  await expect(ad).toContainText("Enter the sanctioned amount.");
  await ad.getByRole("button", { name: "Close" }).click();
  await a.close();

  // Accounts: Kiran's SBI loan has paid out ₹15 L; record the 0.3 % referral fee.
  const c = await browser.newContext(opts);
  const cp = await c.newPage();
  await signInToToday(cp, "accounts@sabarmati.example.com");
  await cp.goto("/bookings?tab=loans");
  await cp.getByRole("link", { name: "Kiran Chauhan" }).first().click();
  const kc = cp.getByTestId("home-loan");
  await expect(kc).toContainText("Expected ₹4,500");
  await kc.getByRole("button", { name: "Mark received" }).click();
  const fd = cp.getByRole("dialog");
  await expect(fd.getByLabel("Amount (₹)")).toHaveValue("4500");
  await fd.getByRole("button", { name: "Save" }).click();
  await expect(fd).toBeHidden();
  await expect(kc).toContainText("₹4,500 received on");
  await c.close();
});
