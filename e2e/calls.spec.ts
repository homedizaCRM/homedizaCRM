import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("calling queue: the telecaller works buyers one at a time, the manager sees today's calls", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "telecaller@sabarmati.example.com");
  await page.getByRole("link", { name: "Calling" }).first().click();
  await expect(page.getByRole("heading", { name: "Calling queue" })).toBeVisible();

  // The due call-back comes first, with a masked number for the telecaller.
  const card = page.getByTestId("queue-lead");
  await expect(card.getByRole("heading", { name: "Bhavesh Modi" })).toBeVisible();
  await expect(card).toContainText("Call-back due");
  await expect(card).toContainText("98XXXXXX03");
  const today = page.getByTestId("calls-today");
  await expect(today).toContainText("Calls2");

  // "Call back later" needs a time; the evening is picked for you.
  await card.getByRole("radio", { name: "Call back later" }).click();
  await expect(card.getByRole("button", { name: "This evening, 6 pm" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await card.getByLabel("Notes").fill("Asked to call after office hours.");
  await card.getByLabel("Minutes").fill("3");
  await card.getByRole("button", { name: "Save and next" }).click();
  await expect(card.getByRole("heading", { name: "Bhavesh Modi" })).toBeHidden();
  await expect(card).toContainText("New lead");
  await expect(today).toContainText("Calls3");

  // Skip this one for later; it can be brought back.
  const skipped = await card.getByRole("heading", { level: 2 }).textContent();
  await card.getByRole("button", { name: "Later today" }).click();
  await expect(card.getByRole("heading", { name: skipped! })).toBeHidden();
  await expect(page.getByText("1 set aside")).toBeVisible();

  // Nobody answered: logged, and the next buyer loads.
  const next = await card.getByRole("heading", { level: 2 }).textContent();
  await card.getByRole("radio", { name: "No answer" }).click();
  await card.getByRole("button", { name: "Save and next" }).click();
  await expect(card.getByRole("heading", { name: next! })).toBeHidden();
  await expect(today).toContainText("Calls4");
  await page.getByRole("button", { name: "Bring them back" }).click();
  await expect(page.getByText("1 set aside")).toBeHidden();
  expect(problems).toEqual([]);
});

test("calling queue: the manager's Team today and queue rules", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/calls");
  await page.getByRole("link", { name: "Team today" }).click();
  const table = page.getByTestId("calls-team");
  await expect(table.getByRole("row", { name: /Imran Sheikh/ })).toBeVisible();
  const rules = page.getByTestId("queue-rules");
  await rules.getByLabel("Tries before giving up").fill("4");
  await rules.getByRole("button", { name: "Save rules" }).click();
  await expect(rules.getByText("Saved.")).toBeVisible();
  await rules.getByLabel("Tries before giving up").fill("3");
  await rules.getByRole("button", { name: "Save rules" }).click();
  await expect(rules.getByText("Saved.")).toBeVisible();
  expect(problems).toEqual([]);
});
