import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("workflows: a ready-made rule, switch it on, and a new lead gets its task", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "admin@sabarmati.example.com");
  await page.goto("/settings/workflows");
  const fast = page.getByTestId("workflow-row").filter({ hasText: "Call new leads fast" });
  await expect(fast.getByRole("switch")).toBeChecked();

  await page.getByRole("button", { name: "Use the ready-made workflow Missed site visit" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save workflow" }).click();
  await expect(page).toHaveURL(/\/settings\/workflows\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "Missed site visit" })).toBeVisible();
  const toggle = page.getByRole("switch", { name: "Switch Missed site visit on or off" });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();

  // "Call new leads fast" is on: a new lead gets the call task straight away.
  const run = String(Date.now()).slice(-5);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Quick add" }).click();
  const dialog = page.getByRole("dialog", { name: "Quick add a lead" });
  await dialog.getByLabel("Full name").fill(`Flow Buyer ${run}`);
  await dialog.getByLabel("Mobile number").fill(`70009${run}`);
  await dialog.getByLabel("Source").selectOption("walk_in");
  await dialog.getByLabel("They agreed to be contacted about their enquiry.").check();
  await dialog.getByRole("button", { name: "Save lead" }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("Call the new lead").first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  expect(problems).toEqual([]);
});

test("managers do not see workflows", async ({ page }) => {
  await signInToToday(page, "manager@sabarmati.example.com");
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Workflows" })).toHaveCount(0);
});
