import { expect, test } from "@playwright/test";
import { signIn, watchConsole } from "./helpers";

test("an agent works a lead: task, WhatsApp, site visit, My day and Visits", async ({ page }) => {
  const problems = watchConsole(page);
  await signIn(page, "agent@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  await expect(page.getByRole("heading", { name: "My day" })).toBeVisible();
  await expect(page.getByText("Call back about the 4 BHK price sheet")).toBeVisible();

  await page.goto("/leads?followup=overdue");
  await expect(page.getByRole("link", { name: "Rohan Bhatt" }).first()).toBeVisible();

  await page.getByRole("link", { name: "Rohan Bhatt" }).first().click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);

  const title = `E2E task ${Date.now()}`;
  await page.getByRole("button", { name: "Add task" }).click();
  await page.getByLabel("What needs doing?").fill(title);
  await page.getByRole("button", { name: "Save task" }).click();
  await expect(page.getByText(title)).toBeVisible();
  await page.getByRole("button", { name: `Mark ${title} done` }).click();
  await expect(page.getByRole("button", { name: `Mark ${title} done` })).toHaveCount(0);

  await page.getByRole("button", { name: "WhatsApp" }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("message-row").first()).toBeVisible();

  await page.getByRole("button", { name: "Book visit" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Book visit" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("visit-row")).not.toHaveCount(0);

  await page.goto("/visits");
  await expect(page.getByRole("heading", { level: 1, name: "Site visits" })).toBeVisible();
  await expect(page.getByTestId("visit-row").first()).toBeVisible();
  expect(problems).toEqual([]);
});
