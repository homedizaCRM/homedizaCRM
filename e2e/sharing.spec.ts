import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("partner inventory: see a partner firm's live flats and ask to hold one", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "manager@sabarmati.example.com");
  await page.goto("/inventory?tab=partners");
  await page.getByRole("link", { name: /Shreeji Skyview/ }).click();
  await expect(page.getByRole("heading", { name: "Shreeji Skyview" })).toBeVisible();
  await expect(page.getByText("Shreeji Developers").first()).toBeVisible();
  // Booked flats show as booked, never who booked them.
  await expect(page.getByTestId("live-units").first()).toContainText("Booked");
  await page.getByRole("button", { name: "Ask to hold flat A-304" }).click();
  const ask = page.getByRole("dialog", { name: "Ask to hold flat A-304" });
  await ask.getByLabel("Hold for").selectOption("24");
  await ask.getByLabel("Note for the firm (optional)").fill("Buyer visiting tomorrow");
  await ask.getByRole("button", { name: "Send request" }).click();
  await expect(ask).toBeHidden();
  const mine = page.getByTestId("my-hold-request").filter({ hasText: "A-304" });
  await expect(mine).toContainText("Waiting");
  expect(problems).toEqual([]);
});

test("sharing: answer a partner's request, make a live link, open it, switch it off", async ({
  page,
  context,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/inventory");
  await page.getByRole("link", { name: "Sabarmati Skyline" }).first().click();
  await page.getByRole("tab", { name: "Partners" }).click();
  const req = page.getByTestId("hold-request").filter({ hasText: "Navrangpura Homes" });
  await expect(req).toContainText("Buyer visiting on Saturday morning");
  await req.getByRole("button", { name: "Decline" }).click();
  await req.getByLabel("Reason (optional, the partner sees it)").fill("Already promised");
  await req.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByText("No partner is waiting for an answer.")).toBeVisible();

  await page.getByRole("button", { name: "New live link" }).click();
  const dialog = page.getByRole("dialog", { name: "New live link" });
  await dialog.getByLabel("Partner firm").fill("Satellite Brokers");
  await dialog.getByRole("button", { name: "Make link" }).click();
  const url = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
  expect(url).toMatch(/\/live\/[0-9a-f-]{36}\.[\w-]{32}$/);
  await dialog.getByRole("button", { name: "Done" }).click();

  // Anyone with the link sees the flats, without signing in.
  const guest = await context.browser()!.newPage();
  await guest.goto(new URL(url).pathname);
  await expect(guest.getByRole("heading", { name: "Sabarmati Skyline" })).toBeVisible();
  await expect(guest.getByText("Shared with Satellite Brokers")).toBeVisible();
  await expect(guest.getByTestId("live-units").first()).toBeVisible();

  const card = page.getByTestId("live-link").filter({ hasText: "Satellite Brokers" });
  await card.getByRole("button", { name: "Switch off" }).click();
  await page
    .getByRole("dialog", { name: "Switch off the link for Satellite Brokers?" })
    .getByRole("button", { name: "Switch off" })
    .click();
  await expect(card).toContainText("Switched off");
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();
  await guest.close();
  expect(problems).toEqual([]);
});

test("channel partners do not see partner inventory", async ({ page }) => {
  await signInToToday(page, "partner@sabarmati.example.com");
  await page.goto("/inventory");
  await expect(page.getByRole("link", { name: "Partner inventory" })).toHaveCount(0);
});
