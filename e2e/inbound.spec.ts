import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

const run = String(Date.now()).slice(-5);

test("leads arrive from the enquiry page and the webhook, routed with an SLA", async ({
  page,
  browser,
  request,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/settings/sources");
  await expect(page.getByRole("heading", { name: "Lead sources" })).toBeVisible();

  // The website form: copy its enquiry page address and fill it in as a buyer would.
  const web = page.getByTestId("source-web_form").first();
  await web.locator("summary").click();
  const formUrl = await web.getByRole("textbox", { name: "Enquiry page" }).inputValue();
  const webAddress = await web.getByRole("textbox", { name: "Web address" }).inputValue();

  const buyer = await (await browser.newContext()).newPage();
  await buyer.goto(formUrl);
  await buyer.getByLabel("Your name").fill(`Form Buyer ${run}`);
  await buyer.getByLabel("Mobile number").fill(`98251${run}`);
  await buyer.getByLabel("I agree that").check();
  await buyer.getByRole("button", { name: "Send enquiry" }).click();
  await expect(buyer.getByText("Thank you")).toBeVisible();

  // The same source also accepts JSON from a website or Zapier.
  const res = await request.post(webAddress, {
    data: { name: `Api Buyer ${run}`, phone: `98252${run}`, consent_whatsapp: true },
  });
  expect(res.status()).toBe(200);

  // A wrong token is not found; a Google lead with the wrong key is refused.
  expect((await request.post(`${webAddress}x`, { data: {} })).status()).toBe(404);
  const google = page.getByTestId("source-google_ads").first();
  await google.locator("summary").click();
  const googleUrl = await google.getByRole("textbox", { name: "Web address" }).inputValue();
  const bad = await request.post(googleUrl, {
    data: { google_key: "wrong", user_column_data: [] },
  });
  expect(bad.status()).toBe(401);

  // Both arrive as new leads, assigned by the "Website and ads" rule, waiting for a first call.
  await expect
    .poll(
      async () => {
        await page.goto(`/leads?view=waiting&q=${encodeURIComponent(`Buyer ${run}`)}`);
        return page.locator("tbody tr").count();
      },
      { timeout: 30_000 },
    )
    .toBe(2);
  await expect(
    page
      .locator("tbody")
      .getByText(/Respond (in|by)/)
      .first(),
  ).toBeVisible();
  await page.getByRole("link", { name: `Form Buyer ${run}`, exact: true }).click();
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.getByText("Came in from Website enquiry")).toBeVisible();

  await page.goto("/settings/routing");
  await expect(page.getByText("Website and ads")).toBeVisible();
  expect(problems).toEqual([]);
});
