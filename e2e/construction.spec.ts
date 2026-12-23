import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

// A tiny valid PNG (1×1).
const png = {
  name: "site.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
};

test("construction: a stage is marked done, its installments fall due, a demand letter and a site photo", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");

  // Visat Heights: five of eight stages done; Slab 12 demanded two installments.
  await page.goto("/inventory");
  await page
    .getByRole("link", { name: /Visat Heights/ })
    .first()
    .click();
  await page.getByRole("tab", { name: /Construction/ }).click();
  const board = page.getByTestId("construction-board");
  await expect(board).toContainText("5 of 8 stages done");
  const rows = board.getByTestId("stage-row");
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(4)).toContainText("Slab 12");
  await expect(rows.nth(4)).toContainText("2 installments · ₹17 L demanded");
  await expect(rows.nth(5)).toContainText("2 installments · ₹12 L waiting");

  // Brickwork is done today: both installments fall due.
  await rows.nth(5).getByRole("button", { name: "Mark done" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2 installments (₹12 L) will fall due 15 days after");
  await dialog.getByRole("button", { name: "Mark done" }).click();
  await expect(dialog.getByTestId("complete-result")).toContainText("2 installments are now due");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(board).toContainText("6 of 8 stages done");

  // A site update with a photo; the staff-only sample shows as such.
  await board.getByRole("button", { name: "Post update" }).first().click();
  await dialog.getByLabel("Title").fill("Brickwork done on all floors");
  await dialog.getByLabel("Stage (optional)").selectOption({ label: "Brickwork" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  const card = board.getByTestId("update-card").filter({ hasText: "Brickwork done on all floors" });
  await expect(card).toContainText("Buyers see this");
  await expect(
    board.getByTestId("update-card").filter({ hasText: "Cement delivery" }),
  ).toContainText("Staff only");
  await card.locator('[data-testid^="photo-input-"]').setInputFiles(png);
  const photo = card.getByRole("img", { name: /Brickwork done on all floors, photo 1/ });
  await expect(photo).toBeVisible();
  const img = await page.request.get((await photo.getAttribute("src"))!);
  expect(img.status()).toBe(200);

  // Nisha Rao's booking: the installment says why it is due and has a demand letter.
  await page.goto("/bookings");
  await page.getByRole("link", { name: "Nisha Rao" }).filter({ visible: true }).first().click();
  await page.waitForURL(/\/bookings\/[0-9a-f-]{36}$/);
  const stageLines = page.getByTestId("payment-stage");
  await expect(stageLines.filter({ hasText: "Demanded: Brickwork done" })).toBeVisible();
  const letter = page
    .locator("li")
    .filter({ has: stageLines.filter({ hasText: "Demanded: Brickwork done" }) })
    .getByRole("link", { name: "Demand letter" });
  const res = await page.request.get((await letter.getAttribute("href"))!);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect(problems).toEqual([]);
});
