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

test("rental money: bill the owner's brokerage, download the lease summary, feed homes to a portal", async ({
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

  // M30: owners' homes go to property portals through a feed link.
  await page.goto("/inventory?tab=portals");
  const feeds = page.getByTestId("feeds");
  await feeds.getByRole("button", { name: "Add feed" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Portal").selectOption("magicbricks");
  await dialog.getByLabel("Rental").uncheck();
  await dialog.getByLabel("Contact name").fill("Resale desk");
  await dialog.getByLabel("Contact mobile").fill("98250 22222");
  await dialog.getByRole("button", { name: "Make feed" }).click();
  await expect(feeds.getByText(/Feed made/)).toBeVisible();
  const feedRow = feeds.getByTestId("feed-row").filter({ hasText: "MagicBricks" });
  const url = await feedRow.getByRole("textbox", { name: "Feed link" }).inputValue();
  const xml = await (await page.request.get(url)).text();
  expect(xml).toContain("<headline>Well-kept 2 BHK resale in Shilp Residency</headline>");
  expect(xml).not.toContain("4 BHK bungalow for rent"); // rentals are not in this feed
  expect(xml).not.toContain("C-202"); // never the flat number
  expect(xml).toContain("<phone>+919825022222</phone>");
  const photo = xml.match(/<photo>([^<]+)<\/photo>/)![1]!;
  const img = await page.request.get(photo);
  expect(img.status()).toBe(200);
  expect(img.headers()["content-type"]).toBe("image/png");
  const json = await (await page.request.get(`${url}?format=json`)).json();
  expect(json.listings.length).toBeGreaterThan(0);

  await feedRow.getByRole("button", { name: /Switch off/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Switch off" }).click();
  await expect(feeds.getByTestId("feed-row").filter({ hasText: "MagicBricks" })).toHaveCount(0);
  expect((await page.request.get(url)).status()).toBe(404);
  expect(problems).toEqual([]);
});
