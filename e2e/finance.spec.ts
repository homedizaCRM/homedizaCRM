import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4 sample bill"),
});

test("accounts carry over regular costs, add a bill, see profit and export for the CA", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "accounts@sabarmati.example.com");
  await page.getByRole("link", { name: "Profit" }).first().click();
  await page.waitForURL(/\/finance/);

  // Profit: the year's figures, the month chart and its table.
  await expect(page.getByTestId("profit-hero")).toBeVisible();
  await expect(page.getByTestId("cost-lines")).toContainText("Salaries");
  await expect(page.getByTestId("cost-lines")).toContainText("Office rent");
  await page.getByText("Show the figures").click();
  await expect(page.getByTestId("profit-table").locator("tbody tr")).toHaveCount(13);

  // Expenses: this month has one bill so far; carry last month's regular costs in.
  await page.getByRole("link", { name: "Expenses" }).click();
  const panel = page.getByTestId("expenses-panel");
  await expect(panel.getByTestId("month-total")).toHaveText("₹1,850");
  await panel.getByRole("button", { name: "Add regular costs (3)" }).click();
  await expect(panel.getByTestId("month-total")).toHaveText("₹1,68,030");
  await expect(panel.getByRole("button", { name: /Add regular costs/ })).toHaveCount(0);

  // A new expense with GST, then its bill.
  await panel.getByRole("button", { name: "Add expense" }).click();
  const form = page.getByTestId("expense-form");
  await form.getByLabel("Category").selectOption("marketing");
  await form.getByLabel("Amount paid (₹)").fill("11,800");
  await form.getByLabel("GST in it (₹)").fill("1,800");
  await form.getByLabel("Paid to").fill("Riverside Hoardings");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(panel.getByTestId("month-total")).toHaveText("₹1,79,830");
  const row = panel.getByTestId("expense-row").filter({ hasText: "Riverside Hoardings" });
  await expect(row).toContainText("₹1,800");
  await row.locator('input[type="file"]').setInputFiles(pdf("Hoarding bill.pdf"));
  await expect(row.getByRole("link", { name: "Bill 1" })).toBeVisible();
  const bill = await page.request.get(
    (await row.getByRole("link", { name: "Bill 1" }).getAttribute("href"))!,
  );
  expect(bill.status()).toBe(200);

  // GST over the amount is refused.
  await panel.getByRole("button", { name: "Add expense" }).click();
  await form.getByLabel("Amount paid (₹)").fill("1,000");
  await form.getByLabel("GST in it (₹)").fill("2,000");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toContainText("The GST can't be more than the amount.");
  await form.getByRole("button", { name: "Cancel" }).click();

  // The CA export: watermarked, with the GST column.
  await page.getByRole("link", { name: "Profit" }).last().click();
  const href = await page.getByTestId("expenses-export").getAttribute("href");
  const csv = await page.request.get(href!);
  expect(csv.status()).toBe(200);
  const text = await csv.text();
  expect(text).toContain("GST (input)");
  expect(text).toContain("Riverside Hoardings");
  expect(text).toContain("Shah & Mehta, Chartered Accountants");
  expect(text).toContain("accounts@sabarmati.example.com");
  expect(problems).toEqual([]);
});

test("a sales agent has no Profit page", async ({ page }) => {
  await signInToToday(page, "agent@sabarmati.example.com");
  await expect(page.getByRole("link", { name: "Profit" })).toHaveCount(0);
  await page.goto("/finance");
  await expect(page.getByText("You don't have access to the firm's money pages.")).toBeVisible();
  const csv = await page.request.get("/api/finance/expenses/export");
  expect(csv.status()).toBe(403);
});
