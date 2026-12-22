import { expect, test } from "@playwright/test";
import { signInToToday, waitForSms, watchConsole } from "./helpers";

test("booking papers: staff send them, the buyer accepts one with a code and asks to change the other", async ({
  page,
  browser,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "accounts@sabarmati.example.com");
  await page.goto("/bookings");
  await page.getByRole("link", { name: "Kiran Chauhan" }).filter({ visible: true }).first().click();
  const card = page.getByTestId("booking-papers");
  const form = card.getByTestId("paper-booking_form");
  const letter = card.getByTestId("paper-allotment_letter");
  await expect(form).toContainText("Waiting for buyer");
  await expect(letter).toContainText("Draft");
  const pdf = await page.request.get(
    (await letter.getByRole("link", { name: "PDF" }).getAttribute("href"))!,
  );
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  await letter.getByRole("button", { name: "Send to buyer" }).click();
  await expect(letter.getByText(/^Sent\./)).toBeVisible();
  await expect(letter).toContainText("Waiting for buyer");
  const url = await page
    .getByTestId("buyer-link-panel")
    .getByRole("textbox", { name: "Buyer link" })
    .inputValue();

  // The buyer, in a fresh browser.
  const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
  const buyer = await browser.newPage({ baseURL, locale, timezoneId, viewport, userAgent });
  const buyerProblems = watchConsole(buyer);
  await buyer.goto(new URL(url).pathname);
  await buyer.getByLabel("Last 4 digits").fill("0108");
  await buyer.getByRole("button", { name: "Open my page" }).click();
  const papers = buyer.getByTestId("buyer-papers");
  await expect(papers).toContainText("2 papers are waiting for you");

  // Accept the booking form with the code sent by SMS.
  const bf = papers.getByTestId("buyer-paper-booking_form");
  await bf.getByRole("button", { name: "Accept" }).click();
  const since = Date.now();
  await bf.getByRole("button", { name: "Send me a code" }).click();
  await expect(bf.getByText(/We sent a 6-digit code by SMS to 70XXXXXX08/)).toBeVisible();
  const sms = await waitForSms("+917000000108", since);
  const code = /\b(\d{6})\b/.exec(sms.text)![1]!;
  await bf.getByLabel("6-digit code").fill(code === "000000" ? "111111" : "000000");
  await bf.getByRole("checkbox").check();
  await bf.getByRole("button", { name: "Accept now" }).click();
  await expect(bf.getByText("That code is not right. Check it and try again.")).toBeVisible();
  await bf.getByLabel("6-digit code").fill(code);
  await bf.getByRole("button", { name: "Accept now" }).click();
  await expect(bf).toContainText("Accepted");
  await expect(bf).toContainText("you accepted it");

  // Ask for a change on the allotment letter.
  const al = papers.getByTestId("buyer-paper-allotment_letter");
  await al.getByRole("button", { name: "Ask for changes" }).click();
  await al.getByLabel("What should we change?").fill("Please add my husband as co-applicant.");
  await al.getByRole("button", { name: "Send" }).click();
  await expect(al).toContainText("Changes asked");
  await expect(papers).toContainText("Your papers from the firm.");
  expect(buyerProblems).toEqual([]);
  await buyer.close();

  // Staff see both answers and can make a new letter.
  await page.reload();
  await expect(form).toContainText("Accepted");
  await expect(form).toContainText("by code to their mobile");
  await expect(card.getByText("Please add my husband as co-applicant.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Make allotment letter" })).toBeVisible();
  const accepted = await page.request.get(
    (await form.getByRole("link", { name: "PDF" }).getAttribute("href"))!,
  );
  expect(accepted.headers()["content-type"]).toBe("application/pdf");

  expect(problems).toEqual([]);
});
