import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

// Runs first: it leaves two open offers on B-402 (₹68 L and ₹73 L) for the next test.
test("resale: an agent makes an offer from the buyer's lead page", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/inventory?tab=resale");
  await page.getByTestId("resale-board").getByRole("link", { name: /B-402/ }).first().click();
  // Darshan's or Sneha's lead: withdraw the offer, then make a fresh one.
  const row = page.getByTestId("unit-offer").filter({ hasText: "Countered" });
  await row.locator('a[href^="/leads/"]').click();
  const card = page.getByTestId("lead-offers");
  await expect(card).toContainText("Countered");
  await card.getByRole("button", { name: "Withdraw" }).click();
  await expect(card).toContainText("Withdrawn");
  await card.getByRole("button", { name: "Make offer" }).click();
  const form = page.getByTestId("offer-form");
  await form.getByLabel("Offer amount").fill("73 L");
  await form.getByRole("button", { name: "Record offer" }).click();
  await expect(card.getByTestId("lead-offer").first()).toContainText("₹73 L");
  await expect(card.getByTestId("lead-offer").first()).toContainText("Open");
  // The activity says so.
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.getByText(/Offer of ₹73 L on Shivalik Greens/).first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("resale: the owner accepts a buyer's offer, starts the deal, ticks papers, registers and bills both sides", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");

  // Inventory → Resale deals: one deal at agreement, open offers on B-402.
  await page.goto("/inventory?tab=resale");
  const board = page.getByTestId("resale-board");
  await expect(board.getByTestId("deal-row")).toHaveCount(1);

  // The flat's page: accept the open offer, then start the deal.
  await board.getByRole("link", { name: /B-402/ }).first().click();
  const offers = page.getByTestId("unit-offers");
  const open = offers
    .getByTestId("unit-offer")
    .filter({ hasText: "₹73 L" })
    .filter({ hasText: "Open" });
  await open.getByRole("button", { name: "Accept" }).click();
  const accepted = offers
    .getByTestId("unit-offer")
    .filter({ hasText: "₹73 L" })
    .filter({ hasText: "Accepted" });
  await accepted.getByRole("button", { name: "Start deal" }).click();
  const form = page.getByTestId("deal-form");
  await form.getByLabel("Token paid", { exact: true }).fill("1.5 L");
  await form.getByRole("button", { name: "Start deal" }).click();

  // The deal page.
  await page.waitForURL(/\/inventory\/resale\/[0-9a-f-]{36}$/);
  const deal = page.getByTestId("deal-view");
  await expect(deal.getByText("Token paid").first()).toBeVisible();
  await expect(deal.getByTestId("deal-papers")).toContainText("0 of 7 papers");
  await deal.getByRole("checkbox", { name: /Index II/ }).click();
  await expect(deal.getByTestId("deal-papers")).toContainText("1 of 7 papers");

  // Agreement, then registration.
  await deal.getByTestId("deal-advance").click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(deal.getByTestId("deal-step-agreement")).not.toContainText("Not yet");
  await deal.getByTestId("deal-advance").click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(deal.getByTestId("deal-step-registered")).not.toContainText("Not yet");
  await expect(deal.getByTestId("deal-advance")).toHaveCount(0);

  // Brokerage from the seller: a draft invoice billed to the owner.
  await deal.getByTestId("invoice-seller").click();
  await page.waitForURL(/\/bookings\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("Billed to")).toHaveValue("Hemant Vyas");
  await expect(page.getByLabel("Description").first()).toHaveValue(
    /Brokerage on resale of Shivalik Greens/,
  );

  // The flat is sold.
  await page.goto("/inventory?tab=resale");
  await expect(page.getByTestId("deal-row")).toHaveCount(2);
  await expect(page.getByTestId("resale-board")).toContainText("Registered");
  expect(problems).toEqual([]);
});
