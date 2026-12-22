import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("morning digest: Today shows what needs attention, the email preview and the switch", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "telecaller@sabarmati.example.com");
  const card = page.getByTestId("digest");
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name: "Your morning digest" })).toBeVisible();

  // The email as it stands: counts and a link, no phone numbers.
  await card.getByTestId("digest-preview").click();
  const dialog = page.getByRole("dialog");
  const text = dialog.getByTestId("digest-email-text");
  await expect(text).toContainText("Good morning. Here is your day at Sabarmati Realty.");
  await expect(text).toContainText("/today");
  await expect(text).not.toContainText("+91");
  await dialog.getByRole("button", { name: /close/i }).click();

  // Switch the morning email off; it stays off after a reload.
  const sw = card.getByTestId("digest-email");
  await expect(sw).toHaveAttribute("data-state", "checked");
  await sw.click();
  await expect(sw).toHaveAttribute("data-state", "unchecked");
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(page.getByTestId("digest-email")).toHaveAttribute("data-state", "unchecked");
  await page.getByTestId("digest-email").click();
  await expect(page.getByTestId("digest-email")).toHaveAttribute("data-state", "checked");
  expect(problems).toEqual([]);
});
