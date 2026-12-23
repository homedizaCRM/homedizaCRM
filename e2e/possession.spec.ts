import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("possession: staff track the checklist and snags, the buyer reports one, keys are handed over", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");

  // Bookings → Possession lists Kiran's flat, 25 days away with snags open.
  await page.goto("/bookings?tab=possession");
  const list = page.getByTestId("possession-list");
  await expect(list.getByText("Kiran Chauhan").filter({ visible: true })).toBeVisible();
  await expect(list).toContainText("In 25 days");
  await list.getByRole("link", { name: "Kiran Chauhan" }).filter({ visible: true }).click();

  const panel = page.getByTestId("possession");
  await expect(panel).toContainText("Snags open");
  await expect(panel).toContainText("2 of 7 done");
  await expect(panel.getByTestId("snag")).toHaveCount(3);

  // Tick a checklist item and add a snag.
  await panel.getByRole("button", { name: "Society membership done" }).click();
  await expect(panel).toContainText("3 of 7 done");
  await panel.getByLabel("What needs fixing").fill("Bedroom switch board is loose");
  await panel.getByRole("button", { name: "Add" }).click();
  await expect(panel.getByTestId("snag")).toHaveCount(4);
  const sw = panel.getByTestId("snag").filter({ hasText: "switch board" });
  await sw.getByRole("button", { name: "Mark fixed" }).click();
  await expect(sw).toContainText("fixed");

  const url = await page
    .getByTestId("buyer-link-panel")
    .getByRole("textbox", { name: "Buyer link" })
    .inputValue();

  // The buyer, in a fresh browser: sees the date, reports a snag and accepts a fixed one.
  const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
  const buyer = await browser.newPage({ baseURL, locale, timezoneId, viewport, userAgent });
  const buyerProblems = watchConsole(buyer);
  await buyer.goto(new URL(url).pathname);
  await buyer.getByLabel("Last 4 digits").fill("0108");
  await buyer.getByRole("button", { name: "Open my page" }).click();
  const card = buyer.getByTestId("buyer-possession");
  await expect(card).toContainText("Your possession");
  await expect(card).toContainText("In 25 days");
  await expect(card).not.toContainText("site office"); // staff notes stay with staff
  await card.getByLabel("Report something to fix").fill("Living room paint is patchy");
  await card.getByRole("button", { name: "Send" }).click();
  await expect(card.getByText("Thanks. Your agent has been told.")).toBeVisible();
  await expect(card.getByTestId("buyer-snags")).toContainText("Living room paint is patchy");
  const tile = card.getByTestId("buyer-snags").locator("li").filter({ hasText: "tiles" });
  await tile.getByRole("button", { name: "Looks good" }).click();
  await expect(tile).toContainText("You accepted this");
  expect(buyerProblems).toEqual([]);
  await buyer.close();

  // Back at the office: the buyer's snag is there; hand over the keys.
  await page.reload();
  await expect(
    panel.getByTestId("snag").filter({ hasText: "Living room paint is patchy" }),
  ).toContainText("From the buyer");
  await panel.getByTestId("hand-over").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("snags are still open");
  await dialog.getByLabel("Number of keys").fill("3");
  await dialog.getByRole("button", { name: "Confirm handover" }).click();
  await expect(panel.getByTestId("handed-over")).toContainText("3 keys");
  await expect(panel).toContainText("Handed over");

  // The lead's history says so.
  await page.getByRole("link", { name: "Open lead" }).click();
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.getByText(/Keys handed over/).first()).toBeVisible();
  expect(problems).toEqual([]);
});
