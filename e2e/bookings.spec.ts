import { expect, test } from "@playwright/test";
import { signIn, signInToToday, watchConsole } from "./helpers";

test("a manager records a booking from the lead and tracks the buyer's payments", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signIn(page, "manager@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  await page.goto("/leads");
  await page.getByRole("link", { name: "Sneha Kapadia" }).first().click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);
  await page.getByRole("link", { name: "Record booking" }).click();
  await page.waitForURL(/\/bookings\?lead=/);

  const dialog = page.getByRole("dialog", { name: "Record a booking" });
  await expect(dialog.getByLabel("Buyer (lead)")).toHaveValue(/[0-9a-f-]{36}/);
  const unit = await dialog
    .locator("#bk-unit option", { hasText: "Sabarmati Skyline" })
    .first()
    .getAttribute("value");
  await dialog.getByLabel("Unit").selectOption(unit!);
  await expect(dialog.getByLabel("Agreement value").first()).not.toHaveValue("");
  await dialog.getByLabel("Agreement value").first().fill("1.9 Cr");
  await dialog.locator("#bk-token").fill("1.5 L");
  await dialog.getByRole("button", { name: "Save booking" }).click();

  await page.waitForURL(/\/bookings\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Sneha Kapadia" })).toBeVisible();
  // Sabarmati Skyline has a 2.5 % project rule: 1.9 Cr → ₹4.75 L brokerage.
  await expect(page.getByText("2.5% of agreement value")).toBeVisible();
  await expect(page.getByText("₹4.75 L").first()).toBeVisible();

  await page.getByRole("button", { name: "Add payment" }).click();
  const pay = page.getByRole("dialog", { name: "Add payment" });
  await pay.getByLabel("Payment").fill("On agreement (10%)");
  await pay.getByLabel("Amount").fill("17.5 L");
  await pay.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("On agreement (10%)", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Mark received" }).click();
  const rc = page.getByRole("dialog", { name: "Record a receipt" });
  await rc.getByLabel("Amount").fill("7.5 L");
  await rc.getByRole("button", { name: "Mark received" }).click();
  await expect(page.getByText("Part paid")).toBeVisible();

  await page.getByRole("button", { name: "Move to Agreement done" }).click();
  await expect(page.getByRole("button", { name: "Move to Confirmed" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("the owner raises, issues and downloads a GST invoice", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/bookings");
  await page.getByRole("link", { name: "Kiran Chauhan" }).first().click();
  await page.waitForURL(/\/bookings\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/SR\/\d{4}-\d{2}\/0001/)).toBeVisible();

  await page.getByRole("button", { name: "Raise invoice" }).click();
  await page.waitForURL(/\/bookings\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Draft invoice" })).toBeVisible();
  await expect(page.getByText("Same state: CGST + SGST")).toBeVisible();
  await page.getByLabel("Description").fill("Brokerage, second instalment (50%)");
  await page.getByRole("button", { name: "Issue invoice" }).click();
  const issue = page.getByRole("dialog", { name: "Issue this invoice?" });
  await issue.getByRole("button", { name: "Issue" }).click();
  await expect(page.getByRole("heading", { name: /SR\/\d{4}-\d{2}\/0002/ })).toBeVisible();

  const href = await page.getByRole("link", { name: "Download PDF" }).getAttribute("href");
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");

  await page.getByRole("button", { name: "Record payment" }).click();
  const rp = page.getByRole("dialog", { name: "Record a payment" });
  await rp.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Fully settled")).toBeVisible();
  expect(problems).toEqual([]);
});
