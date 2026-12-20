import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("owners and leases: record a lease on a rental home, see it under Leases, then end it", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "admin@sabarmati.example.com");

  await page.goto("/inventory?tab=owners");
  await page.getByRole("link", { name: "Sunita Mehta" }).first().click();
  const card = page.getByTestId("listing-card").filter({ hasText: "Orchid Heights" });
  await expect(card.getByText("₹26,000 / month")).toBeVisible();
  await card.getByRole("button", { name: "Record a lease" }).click();

  const dialog = page.getByRole("dialog", { name: "Record a lease" });
  await expect(dialog.getByLabel("Tenant", { exact: true })).toHaveValue(/.+/);
  await expect(dialog.getByLabel("Monthly rent")).toHaveValue("26000");
  await dialog.getByLabel("From the owner").fill("13000");
  await dialog.getByLabel("From the tenant").fill("13000");
  await dialog.getByRole("button", { name: "Record lease" }).click();
  await expect(dialog).toBeHidden();

  const summary = card.getByTestId("lease-summary");
  await expect(summary.getByText("Kavya Trivedi")).toBeVisible();
  await expect(card.getByText("Rented", { exact: true })).toBeVisible();

  await page.goto("/inventory?tab=leases");
  const row = page.getByTestId("lease-row").filter({ hasText: "A-1102" });
  await expect(row.getByText("Kavya Trivedi")).toBeVisible();
  await expect(page.getByTestId("lease-row").filter({ hasText: "B-604" })).toBeVisible();

  await row.getByRole("button", { name: "End lease" }).click();
  const end = page.getByRole("dialog", { name: "End the lease" });
  await end.getByLabel("Reason (optional)").fill("Job transfer");
  await end.getByRole("button", { name: "End lease" }).click();
  await expect(end).toBeHidden();
  await expect(page.getByTestId("lease-row").filter({ hasText: "A-1102" })).toHaveCount(0);

  await page.getByRole("link", { name: "Past" }).click();
  await expect(page.getByTestId("lease-row").filter({ hasText: "A-1102" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("rental money: bill the owner's brokerage for a lease and download the lease summary", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "admin@sabarmati.example.com");

  await page.goto("/inventory?tab=leases");
  const row = page.getByTestId("lease-row").filter({ hasText: "B-604" });
  const pdf = row.getByRole("link", { name: /Lease summary PDF for/ });
  const href = await pdf.getAttribute("href");
  expect(href).toMatch(/^\/api\/leases\/[0-9a-f-]+\/pdf$/);
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("application/pdf");

  await row.getByRole("button", { name: /Bill brokerage to the owner of/ }).click();
  await expect(page).toHaveURL(/\/bookings\/invoices\/[0-9a-f-]+$/);
  await expect(page.getByLabel("Description").first()).toHaveValue(/Brokerage for letting .*B-604/);
  await expect(page.getByLabel("Amount").first()).toHaveValue("19000");
  await expect(page.getByRole("link", { name: "Back to leases" }).first()).toBeVisible();
  expect(problems).toEqual([]);
});
