import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("pre-launch EOIs: a buyer joins the queue from their lead, a flat is allotted on launch day", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");

  // The pre-launch project's EOIs tab: three waiting, one refunded.
  await page.goto("/inventory");
  await page
    .getByRole("link", { name: /Riverfront Residency/ })
    .first()
    .click();
  await page.getByRole("tab", { name: /EOIs/ }).click();
  const board = page.getByTestId("eoi-board");
  await expect(board.getByTestId("eoi-window")).toContainText("Taking EOIs");
  await expect(board.getByTestId("eoi-row")).toHaveCount(4);
  await expect(board.getByTestId("eoi-row").nth(2)).toContainText("Refunded");
  const projectUrl = page.url();

  // A new EOI from Rohan Bhatt's lead page gets the next number.
  await page.goto("/leads");
  await page.getByRole("link", { name: "Rohan Bhatt" }).first().click();
  const card = page.getByTestId("lead-eois");
  await card.getByRole("button", { name: "Add EOI" }).click();
  const form = page.getByTestId("eoi-form");
  await expect(form.getByLabel("Token amount")).toHaveValue("2 L");
  await form.getByRole("button", { name: "3 BHK" }).click();
  await form.getByLabel("Floor").selectOption("mid");
  await form.getByLabel("Budget up to").fill("1.8 Cr");
  await form.getByRole("button", { name: "Save EOI" }).click();
  await expect(card.getByText("EOI saved. Queue number #005.")).toBeVisible();
  await expect(card).toContainText("#005 in Riverfront Residency");
  const pdf = await page.request.get(
    (await card.getByRole("link", { name: "Acknowledgement" }).first().getAttribute("href"))!,
  );
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.getByText("EOI #005 for Riverfront Residency").first()).toBeVisible();

  // Launch day: allot #002 ahead of #001, which needs "out of turn".
  await page.goto(projectUrl.includes("tab=") ? projectUrl : `${projectUrl}?tab=eoi`);
  await page.getByRole("tab", { name: /EOIs/ }).click();
  const second = board.getByTestId("eoi-row").nth(1);
  await second.getByRole("button", { name: "Allot flat" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 earlier EOI is still waiting.");
  await expect(dialog.getByText("4 of 4 match").first()).toBeVisible();
  const book = dialog.getByRole("button", { name: "Book this flat" });
  await expect(book).toBeDisabled();
  await dialog.getByLabel("Allot out of turn").check();
  await book.click();
  await expect(dialog).toBeHidden();
  await expect(second).toContainText("Booked");
  await second.getByRole("link", { name: /Booked R/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("From EOI #002")).toBeVisible();
  expect(problems).toEqual([]);
});
