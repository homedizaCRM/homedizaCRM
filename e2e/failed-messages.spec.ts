import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("failed WhatsApp messages: Today shows the reason, Retry sends again", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "agent@sabarmati.example.com");
  const card = page.getByTestId("failed-messages");
  await expect(card).toBeVisible();
  const row = card.getByTestId("failed-row").filter({ hasText: "Rohan Bhatt" });
  await expect(row).toContainText("isn't on WhatsApp");

  await page.getByRole("link", { name: "Rohan Bhatt" }).first().click();
  await expect(page.getByTestId("fail-reason").first()).toContainText("isn't on WhatsApp");
  await page.goBack();

  await row.getByRole("button", { name: "Send the WhatsApp message to Rohan Bhatt again" }).click();
  await expect(page.getByTestId("failed-messages")).toHaveCount(0);
  expect(problems).toEqual([]);
});
