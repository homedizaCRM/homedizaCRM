import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("calendar sync: make a private link, the calendar file opens, a new link stops the old one", async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "telecaller@sabarmati.example.com");
  await page.goto("/visits");
  await page.getByTestId("calendar-open").click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Your visits in your own calendar" }),
  ).toBeVisible();

  // Start from no link (a rerun may find one), then make it.
  if (await dialog.getByTestId("calendar-stop").isVisible()) {
    await dialog.getByTestId("calendar-stop").click();
  }
  await dialog.getByTestId("calendar-make").click();
  const url = await dialog.getByTestId("calendar-url").inputValue();
  expect(url).toMatch(/\/api\/calendar\/.+/);
  await expect(dialog.getByTestId("calendar-app-google")).toHaveAttribute(
    "href",
    /calendar\.google\.com.*webcal/,
  );
  await expect(dialog.getByTestId("calendar-app-apple")).toHaveAttribute("href", /^webcal:\/\//);

  // Calendar apps read it without signing in.
  const path = new URL(url).pathname;
  const ics = await request.get(path);
  expect(ics.status()).toBe(200);
  expect(ics.headers()["content-type"]).toContain("text/calendar");
  const body = await ics.text();
  expect(body).toContain("BEGIN:VCALENDAR");
  expect(body).not.toMatch(/\+91\d{10}/);

  // Choose first names; the choice sticks.
  await dialog.getByTestId("calendar-details-names").check();
  await expect(dialog.getByTestId("calendar-details-names")).toBeChecked();

  // A new link stops the old one.
  await dialog.getByTestId("calendar-reset").click();
  await dialog.getByTestId("calendar-reset-confirm").click();
  await expect(dialog.getByTestId("calendar-url")).not.toHaveValue(url);
  expect((await request.get(path)).status()).toBe(404);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("calendar-open")).toHaveText(/Calendar synced/);
  expect(problems).toEqual([]);
});
