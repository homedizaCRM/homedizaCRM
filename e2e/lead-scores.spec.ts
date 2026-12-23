import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("lead scores and duplicates: a manager sees the hottest and cold leads, why a lead scores, and likely duplicates", async ({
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
  // M41: the lead pulse sits in the same rail.
  const pulse = page.getByTestId("lead-pulse");
  await expect(pulse).toContainText("Touches");
  await expect(pulse.getByTestId("pulse-last")).not.toContainText("None yet");
  await expect(card.getByRole("meter", { name: "Lead score out of 100" })).toBeVisible();
  await expect(card.getByRole("heading", { name: "Why this score" })).toBeVisible();
  await expect(card).toContainText("Budget, size and area known");

  // The list: hot only, hottest first.
  await page.goto("/leads?sort=score&band=hot");
  await expect(page.getByLabel("Lead score")).toHaveValue("hot");
  await expect(page.getByLabel("Sort")).toHaveValue("score");
  await expect(page.getByRole("link", { name: "Rohan Bhatt" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Aakash Thakkar" })).toHaveCount(0);

  // M35, same sign-in (keeps the manager under the sign-in limit): possible duplicates.
  await page.goto("/leads/duplicates");
  await expect(page.getByRole("heading", { name: "Possible duplicates" })).toBeVisible();
  const manish = page.getByTestId("dup-pair").filter({ hasText: "Manish Agarwal" });
  await expect(manish).toContainText("Same phone");
  await expect(manish.getByTestId("dup-side")).toHaveCount(2);
  await expect(manish).toContainText("More history");
  // Masked on the server: no full number on the page.
  await expect(manish).not.toContainText("7000000");
  const sides = manish.getByTestId("dup-side");
  await sides.nth(1).getByRole("radio").check();
  await expect(manish.getByTestId("dup-merge")).toBeEnabled();
  // The same name with different numbers: two real people, kept apart.
  const harsh = page.getByTestId("dup-pair").filter({ hasText: "Harsh Vyas" });
  await expect(harsh).toBeVisible();
  await harsh.getByTestId("dup-dismiss").click();
  await expect(page.getByTestId("dup-done")).toContainText("won't come back");
  await page.getByTestId("dup-scan").click();
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(page.getByTestId("dup-pair").filter({ hasText: "Harsh Vyas" })).toHaveCount(0);
  await expect(page.getByTestId("dup-pair").filter({ hasText: "Manish Agarwal" })).toBeVisible();
  await page.goto("/leads");
  await expect(page.getByTestId("leads-duplicates")).toContainText("possible duplicate");
  expect(problems).toEqual([]);
});
