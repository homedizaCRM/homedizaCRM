import { expect, test, type Page } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

// The two admin tests share one sign-in: the per-email sign-in limit (10 in 15 minutes) is a
// real security control, and the whole suite signs the admin in often.
test.describe.serial("admin workflows", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    // Same options as the page fixture (base URL, locale, time zone, device).
    const { baseURL, locale, timezoneId, viewport, userAgent } = test.info().project.use;
    page = await browser.newPage({ baseURL, locale, timezoneId, viewport, userAgent });
    await signInToToday(page, "admin@sabarmati.example.com");
  });
  test.afterAll(async () => {
    await page.close();
  });

  test("workflows: a ready-made rule, switch it on, and a new lead gets its task", async () => {
    const problems = watchConsole(page);
    await page.goto("/settings/workflows");
    const fast = page.getByTestId("workflow-row").filter({ hasText: "Call new leads fast" });
    await expect(fast.getByRole("switch")).toBeChecked();

    await page
      .getByRole("button", { name: "Use the ready-made workflow Missed site visit" })
      .click();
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

  test("workflows: a sweep rule and a test run on one lead", async () => {
    const problems = watchConsole(page);
    // A lead of its own, so the hand-over step changes no lead other specs use.
    const run = String(Date.now()).slice(-5);
    await page.goto("/leads");
    await page.getByRole("button", { name: "Quick add" }).click();
    const add = page.getByRole("dialog", { name: "Quick add a lead" });
    await add.getByLabel("Full name").fill(`Sweep Buyer ${run}`);
    await add.getByLabel("Mobile number").fill(`70008${run}`);
    await add.getByLabel("Source").selectOption("walk_in");
    await add.getByLabel("They agreed to be contacted about their enquiry.").check();
    await add.getByRole("button", { name: "Save lead" }).click();
    await page.waitForURL(/\/leads\/[0-9a-f-]+$/);

    await page.goto("/settings/workflows");
    await page
      .getByRole("button", { name: "Use the ready-made workflow Overdue follow-up" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Overdue by (hours)")).toHaveValue("4");
    // Add a hand-over step to the ready-made rule.
    await dialog.getByRole("button", { name: "Add step" }).click();
    const step = dialog.getByTestId("wf-step").last();
    await step.getByLabel("Then", { exact: true }).selectOption("assign");
    await step.getByLabel("Team member").selectOption({ index: 1 });
    await dialog.getByRole("button", { name: "Save workflow" }).click();
    await expect(page).toHaveURL(/\/settings\/workflows\/[0-9a-f-]+$/);
    await expect(page.getByText("When a follow-up task is 4 hours overdue")).toBeVisible();
    await expect(page.getByText(/hand the lead to/)).toBeVisible();

    // Test it on one lead while it is still off.
    await page.getByRole("button", { name: "Test on a lead" }).click();
    const test = page.getByRole("dialog", { name: "Test this workflow on one lead" });
    await test.getByPlaceholder("Search leads by name or phone").fill(`Sweep Buyer ${run}`);
    await test.getByRole("listitem").first().getByRole("button").click();
    await test.getByRole("button", { name: "Run the steps now" }).click();
    await expect(test.getByTestId("wf-test-result")).toContainText("Finished");
    await expect(test.getByText("Step 1: done")).toBeVisible();
    await test.getByRole("button", { name: "Done" }).click();
    await page.reload();
    await expect(page.getByTestId("workflow-run").first()).toContainText("Test");
    expect(problems).toEqual([]);
  });
});

test("managers do not see workflows", async ({ page }) => {
  await signInToToday(page, "manager@sabarmati.example.com");
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Workflows" })).toHaveCount(0);
});
