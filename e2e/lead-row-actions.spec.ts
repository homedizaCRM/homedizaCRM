import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("quick actions on a lead row, win-back for lost leads, and price news to fitting buyers", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "agent2@sabarmati.example.com");
  await page.goto("/leads");
  const row = page.locator("table tbody tr").first();
  const name = (await row.getByRole("link").first().textContent())!.trim();
  await row.getByRole("button", { name: `Quick actions for ${name}` }).click();

  const panel = page.getByTestId("lead-quick-panel");
  await expect(panel.getByRole("heading", { name })).toBeVisible();
  await expect(panel.getByTestId("lead-quick-history")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Add follow-up" })).toBeVisible();

  await panel.getByLabel("Quick note").fill("Asked for the brochure, call Sunday");
  await panel.getByRole("button", { name: "Save note" }).click();
  await expect(panel.getByText("Note saved.")).toBeVisible();
  await expect(
    panel.getByTestId("lead-quick-history").getByText("Asked for the brochure, call Sunday"),
  ).toBeVisible();

  const stage = panel.getByLabel("Stage");
  const current = await stage.inputValue();
  const other = await stage
    .locator("option")
    .evaluateAll(
      (opts, cur) =>
        (opts as HTMLOptionElement[]).find(
          (o) => o.value !== cur && !/lost|won|booked/i.test(o.text),
        )?.value,
      current,
    );
  await stage.selectOption(other!);
  const otherName = (await stage.locator(`option[value="${other}"]`).textContent())!.trim();
  await panel.getByRole("button", { name: "Change stage" }).click();
  await expect(panel.getByText("Stage changed.")).toBeVisible();
  await expect(
    panel.getByTestId("lead-quick-history").getByText(`→ ${otherName}`, { exact: false }).first(),
  ).toBeVisible();

  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/\/leads(\?.*)?$/);

  // M36, same sign-in (the suite stays under the per-IP sign-in limit): win-back.
  await page.goto("/today");
  await expect(page.getByTestId("winback-today")).toContainText("worth another try");
  await page.getByTestId("winback-today").click();
  await page.waitForURL(/\/leads\/win-back$/);
  await expect(page.getByRole("heading", { name: "Worth another try" })).toBeVisible();

  // Only the agent's own lost leads, with the reason and units that fit now.
  const farhan = page.getByTestId("winback-item").filter({ hasText: "Farhan Sheikh" });
  await expect(farhan).toContainText("Loan didn't work out");
  await expect(farhan.getByTestId("winback-matches")).toContainText("fit now");
  await expect(page.getByTestId("winback-item").filter({ hasText: "Rekha Iyer" })).toHaveCount(0);

  // Reopen: back in play with a call-back.
  await farhan.getByTestId("winback-reopen").click();
  await expect(page.getByTestId("winback-done")).toContainText("Farhan Sheikh is back in play");
  const sanjay = page.getByTestId("winback-item").filter({ hasText: "Sanjay Kapoor" });
  await sanjay.getByRole("combobox", { name: "Snooze for" }).selectOption("30");
  await sanjay.getByTestId("winback-snooze").click();
  await expect(page.getByTestId("winback-done").filter({ hasText: "Sanjay Kapoor" })).toContainText(
    "snoozed",
  );
  await expect(page.getByTestId("winback-tally")).toContainText("1");
  await page.reload();
  await expect(page.getByTestId("winback-item")).toHaveCount(0);

  // The reopened lead has its call-back; moving it to Lost asks for a reason.
  await page.goto("/leads?view=open");
  await page.getByRole("link", { name: "Farhan Sheikh" }).first().click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);
  await expect(page.getByText("Call back: worth another try")).toBeVisible();
  const railStage = page.locator("#rail-stage");
  const lost = await railStage.locator("option", { hasText: "Lost" }).getAttribute("value");
  await railStage.selectOption(lost!);
  await expect(page.getByTestId("lost-confirm")).toBeDisabled();
  await page.getByTestId("lost-reason").selectOption("bought_elsewhere");
  await page.getByLabel("Note (optional)").fill("Booked with another builder");
  await page.getByTestId("lost-confirm").click();
  await expect(page.getByText("Bought elsewhere · Booked with another builder")).toBeVisible();

  // M37, same sign-in: price news. The Skyline price drop reaches the agent's buyer who agreed to offers.
  await page.goto("/today");
  await page.getByTestId("price-news-today").click();
  await page.waitForURL(/\/inventory\/price-news$/);
  const skyline = page.getByTestId("price-news-item").filter({ hasText: "Sabarmati Skyline" });
  await expect(skyline).toContainText("4 prices down");
  await skyline.getByTestId("price-news-tell").click();
  await page.waitForURL(/\/inventory\/price-news\/[0-9a-f-]+$/);
  await expect(page.getByTestId("price-kind-price_down")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("price-news-headline")).toHaveValue(
    "Prices reduced on 4 homes at Sabarmati Skyline",
  );
  const manish = page.getByTestId("price-news-buyer").filter({ hasText: "Manish Agarwal" });
  await expect(manish.getByRole("checkbox")).toBeChecked();
  await page.getByTestId("price-news-send").click();
  await expect(page.getByTestId("price-news-sent")).toContainText("Sent to 1 buyer");
  await page.reload();
  await expect(manish).toContainText("Told");
  await expect(manish.getByRole("checkbox")).toBeDisabled();
  await expect(page.getByTestId("price-news-history")).toContainText("Prices down · 1 sent");
  // A price rise needs its day before the line is filled in.
  await page.getByTestId("price-kind-rise_coming").click();
  await expect(page.getByTestId("price-news-headline")).toHaveValue("");
  await page.getByTestId("price-news-date").fill("2030-01-01");
  await expect(page.getByTestId("price-news-headline")).toHaveValue(
    "Prices at Sabarmati Skyline go up on 1 Jan 2030. Book at today's rates",
  );
  expect(problems).toEqual([]);
});
