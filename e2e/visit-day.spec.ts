import { devices, expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

/** The agent's phone stands about 80 m from Sabarmati Skyline's pin when they check in. */
test.use({
  ...devices["Pixel 7"],
  geolocation: { latitude: 23.0944, longitude: 72.5977, accuracy: 15 },
  permissions: ["geolocation", "clipboard-read", "clipboard-write"],
});

test("site visit day: on my way, check in at the site, finish with feedback, the buyer rates it", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "agent2@sabarmati.example.com");

  // The live board and the seeded visit at the site right now.
  await page.goto("/visits?range=today");
  const live = page.getByTestId("visit-live");
  await expect(live).toBeVisible();
  await expect(page.getByTestId("live-at_site")).toHaveText("1");
  const aakash = page.getByTestId("visit-row").filter({ hasText: "Aakash Thakkar" });
  await expect(aakash.getByTestId("visit-stage")).toHaveText(/At site/);
  await expect(aakash).toContainText(/Checked in \d+ m from the site/);

  // Priya's visit later today: on my way, then check in with the phone's location.
  await page.goto("/visits?range=week");
  const row = page.getByTestId("visit-row").filter({ hasText: "Priya Soni" }).first();
  await row.getByRole("button", { name: "On my way" }).click();
  await expect(row.getByTestId("visit-stage")).toHaveText(/On the way/);
  await row.getByTestId("visit-checkin").click();
  await expect(row.getByTestId("visit-stage")).toHaveText(/At site/);
  await expect(row).toContainText(/Checked in \d+ m from the site/);

  // Finish with the quick form: likes, a concern and the next step.
  await row.getByTestId("visit-finish").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Hot", { exact: true }).click();
  await dialog.getByRole("group", { name: "What they liked" }).getByText("Location").click();
  await dialog.getByRole("group", { name: "What they liked" }).getByText("View").click();
  await dialog.getByRole("group", { name: "What held them back" }).getByText("Loan").click();
  await dialog.getByText("Ready to book").click();
  await dialog.getByRole("button", { name: "Save outcome" }).click();
  await expect(dialog).toBeHidden();
  const done = page.getByTestId("visit-row").filter({ hasText: "Priya Soni" }).filter({
    hasText: "Next: Ready to book",
  });
  await expect(done).toContainText("+ Location");
  await expect(done).toContainText("− Loan");

  // The rating link for the buyer.
  await done.getByRole("button", { name: "Copy rating link" }).click();
  await expect(done.getByRole("button", { name: "Copied" })).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/v\/[0-9a-f-]{36}\.[A-Za-z0-9_-]{32}$/);

  // The buyer opens it without signing in and taps five stars.
  const buyer = await browser.newContext({ ...devices["Pixel 7"] });
  const bp = await buyer.newPage();
  await bp.goto(new URL(url).pathname);
  await expect(bp.getByRole("heading", { level: 1 })).toHaveText("Thanks for visiting, Priya");
  await bp.getByLabel("5 stars").check({ force: true });
  await bp.getByLabel("Anything to tell us? (optional)").fill("Clear answers on the loan.");
  await bp.getByRole("button", { name: "Send rating" }).click();
  // The thank-you note, or the refreshed page that already shows the rating.
  await expect(bp.getByRole("main")).toContainText("5/5");
  await bp.reload();
  await expect(bp.getByText("You rated this visit 5/5. Thank you!")).toBeVisible();
  await buyer.close();

  // Back on the agent's phone, the rating shows on the visit.
  await page.reload();
  await expect(
    page.getByTestId("visit-row").filter({ hasText: "Priya Soni" }).getByTestId("buyer-rating"),
  ).toContainText("Buyer rated 5/5");
  expect(problems).toEqual([]);
});
