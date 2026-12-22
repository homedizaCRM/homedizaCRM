import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("lead scores: a manager sees the team's hottest leads and the ones that went cold, and why a lead scores", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "manager@sabarmati.example.com");

  const first = page.getByTestId("call-first");
  await expect(first.getByRole("heading", { name: "Hottest leads in your team" })).toBeVisible();
  await expect(first.getByRole("link").filter({ hasText: "Rohan Bhatt" })).toContainText("Hot");
  const cold = page.getByTestId("went-cold");
  await expect(cold.getByRole("link").filter({ hasText: "Aakash Thakkar" })).toContainText(
    "Went cold",
  );

  // The lead's score card explains the number.
  await first.getByRole("link").filter({ hasText: "Rohan Bhatt" }).click();
  const card = page.getByTestId("lead-score");
  await expect(card.getByRole("meter", { name: "Lead score out of 100" })).toBeVisible();
  await expect(card.getByRole("heading", { name: "Why this score" })).toBeVisible();
  await expect(card).toContainText("Budget, size and area known");

  // The list: hot only, hottest first.
  await page.goto("/leads?sort=score&band=hot");
  await expect(page.getByLabel("Lead score")).toHaveValue("hot");
  await expect(page.getByLabel("Sort")).toHaveValue("score");
  await expect(page.getByRole("link", { name: "Rohan Bhatt" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Aakash Thakkar" })).toHaveCount(0);
  expect(problems).toEqual([]);
});
