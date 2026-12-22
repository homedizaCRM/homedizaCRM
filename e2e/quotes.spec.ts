import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("quotes: a manager prices a flat for a buyer, the buyer opens the link, books from it, then withdraws it", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
  const opts = { baseURL, locale, timezoneId, viewport, userAgent };
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  await signInToToday(page, "manager@sabarmati.example.com");
  await page.goto("/leads");
  await page.getByRole("link", { name: "Rohan Bhatt" }).first().click();
  const card = page.getByTestId("lead-quotes");
  // The sample quote from the seed.
  await expect(card).toContainText("QT/2026-27/");
  await expect(card).toContainText("Open");

  // A new quote: a Sabarmati Skyline flat, ₹1 L off, a woman buyer.
  await card.getByRole("button", { name: "New quote" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Project").selectOption({ label: "Sabarmati Skyline" });
  await d.getByLabel("Flat").selectOption({ index: 1 });
  await d.getByLabel("Discount").fill("1 L");
  await d.getByRole("switch", { name: "Woman buyer" }).click();
  const sheet = d.getByTestId("cost-sheet");
  await expect(sheet).toContainText("Agreement value");
  await expect(sheet).toContainText("− ₹1,00,000");
  await expect(sheet).toContainText("Waived for a woman buyer");
  await d.getByRole("button", { name: "Save quote" }).click();
  await page.waitForURL(/\/quotes\//);
  const total = (await page.getByTestId("quote-total").textContent())?.trim();
  expect(total).toMatch(/^₹[\d,]+$/);
  await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();

  // The buyer's link: no sign-in, the same total, and a PDF.
  await page.getByRole("button", { name: "Copy buyer link" }).click();
  await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain("/q/");
  const buyer = await browser.newContext(opts);
  const bp = await buyer.newPage();
  await bp.goto(url);
  await expect(bp.getByRole("heading", { name: "Rohan, here is your cost sheet" })).toBeVisible();
  await expect(bp.getByTestId("quote-total")).toHaveText(total!);
  const pdf = await bp.request.get(`${url}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");

  // Book this flat opens the booking form with the buyer and the flat filled in.
  const quoteUrl = page.url();
  await page.getByRole("link", { name: "Book this flat" }).click();
  await page.waitForURL(/\/bookings\?lead=.+&unit=.+/);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goto(quoteUrl);

  // Withdrawn: the link stops working.
  page.once("dialog", (x) => void x.accept());
  await page.getByRole("button", { name: "Withdraw quote" }).click();
  await expect(page.getByText("Withdrawn", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Book this flat" })).toBeHidden();
  await bp.reload();
  await expect(
    bp.getByRole("heading", { name: "This quote is no longer available" }),
  ).toBeVisible();
  await buyer.close();

  expect(problems).toEqual([]);
});
