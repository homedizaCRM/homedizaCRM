import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { signIn, signInToToday, watchConsole } from "./helpers";

test("an owner adds a custom field and fills it on a lead", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");
  await page.goto("/settings/custom-fields");
  await expect(page.getByRole("heading", { name: "Custom fields" })).toBeVisible();
  await expect(page.getByText("Home loan needed")).toBeVisible();

  const label = `Visit transport ${Date.now().toString().slice(-5)}`;
  await page.getByRole("button", { name: "Add field" }).click();
  const dialog = page.getByRole("dialog", { name: "New custom field" });
  await dialog.getByLabel("Field name").fill(label);
  await dialog.getByLabel("Type").selectOption("select");
  await dialog.getByLabel("Options").fill("Own car\nPick-up needed");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(label)).toBeVisible();

  await page.goto("/leads");
  await page.getByRole("link", { name: "Rohan Bhatt" }).first().click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);
  const panel = page.getByRole("region", { name: "More details" });
  await panel.getByRole("button", { name: "Edit" }).click();
  await panel.getByLabel(label).selectOption("Pick-up needed");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(panel.getByText("Pick-up needed")).toBeVisible();

  expect(problems).toEqual([]);
});

test("a manager reads the dashboard, builds and saves a report, and exports it", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signIn(page, "manager@sabarmati.example.com");
  await page.waitForURL((u) => u.pathname === "/today");
  await page.goto("/reports");
  await expect(page.getByTestId("rtile-leads")).toContainText("New leads");
  await expect(page.getByRole("heading", { name: "Brokerage by month" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Open pipeline" })).toBeVisible();
  await expect(page.getByTestId("reports-hero")).toBeVisible();
  // Hovering a month column shows its bookings and brokerage.
  const col = page.getByTestId("reports-trend").getByRole("button").last();
  await col.hover();
  await expect(page.getByTestId("reports-trend").getByRole("status")).toContainText("Brokerage");
  await page.getByRole("link", { name: "This financial year" }).click();
  await page.waitForURL(/period=fy/);

  await page.getByRole("link", { name: "Report builder" }).click();
  await page.waitForURL(/tab=builder/);
  await page.getByLabel("Group by").selectOption("custom:preferred_floor");
  await page.getByRole("button", { name: "Run report" }).click();
  await page.waitForURL(/groupBy=custom%3Apreferred_floor|groupBy=custom:preferred_floor/);
  await expect(page.getByRole("cell", { name: "High (11+)" })).toBeVisible();

  const name = `Floors ${Date.now().toString().slice(-5)}`;
  await page.getByRole("button", { name: "Save report" }).click();
  const dialog = page.getByRole("dialog", { name: "Save this report" });
  await dialog.getByLabel("Report name").fill(name);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Report saved.")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const csv = await readFile((await (await download).path())!, "utf8");
  expect(csv).toContain("Exported by Nidhi Mehta");
  expect(csv).toContain("High (11+)");

  await page.getByRole("link", { name: "Saved reports" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Leads by source this year" })).toBeVisible();

  await page.goto("/leads");
  const leadsDownload = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export" }).click();
  const leadsCsv = await readFile((await (await leadsDownload).path())!, "utf8");
  expect(leadsCsv).toContain("Leads export");
  expect(leadsCsv).toContain("Rohan Bhatt");
  expect(leadsCsv).not.toContain("true,");
  expect(leadsCsv).toContain("Preferred floor");
  expect(problems).toEqual([]);
});
