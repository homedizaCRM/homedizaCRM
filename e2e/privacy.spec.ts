import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

const run = String(Date.now()).slice(-5);
const mobile = `70009${run}`;
const name = `Privacy Buyer ${run}`;

test("an owner records a data request from a lead, downloads the report, then erases the person", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "owner@sabarmati.example.com");

  // A fresh, fictional buyer so the erasure never touches seed data other tests use.
  await page.goto("/leads/new");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Mobile number").fill(mobile);
  await page.getByLabel("I confirm this person agreed").check();
  await page.getByRole("button", { name: "Save lead" }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]+$/);

  // Access request, opened from the lead.
  await page.getByRole("link", { name: "Privacy request" }).click();
  await page.waitForURL(/\/settings\/privacy\?lead=/);
  let dialog = page.getByRole("dialog", { name: "Record a data request" });
  await dialog.getByLabel("What they asked").fill("Wants a copy of what we hold.");
  await dialog.getByRole("button", { name: "Record request" }).click();
  await expect(dialog).toBeHidden();
  const accessCard = page
    .getByRole("listitem")
    .filter({ hasText: "See my data" })
    .filter({ hasText: name });
  await expect(accessCard).toBeVisible();
  const download = page.waitForEvent("download");
  await accessCard.getByRole("link", { name: "Download data report" }).click();
  const report = await readFile((await (await download).path())!, "utf8");
  expect(report).toContain(name);
  expect(report).toContain(mobile);

  // Erasure request, found by mobile number from the privacy page.
  await page.goto("/settings/privacy");
  await page.getByRole("button", { name: "Record a request" }).click();
  dialog = page.getByRole("dialog", { name: "Record a data request" });
  await dialog.getByLabel("Request").selectOption("erasure");
  await dialog.getByLabel("Mobile number").fill(mobile);
  await dialog.getByRole("button", { name: "Record request" }).click();
  await expect(dialog).toBeHidden();
  const eraseCard = page
    .getByRole("listitem")
    .filter({ hasText: "Delete my data" })
    .filter({ hasText: name });
  await eraseCard.getByRole("button", { name: "Erase…" }).click();
  const confirm = page.getByRole("dialog", { name: `Erase ${name}` });
  await confirm.getByLabel("Type ERASE to confirm").fill("ERASE");
  await confirm.getByRole("button", { name: "Erase permanently" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText(name)).toHaveCount(0);

  await page.goto(`/leads?q=${encodeURIComponent(name)}`);
  await expect(page.getByRole("link", { name })).toHaveCount(0);

  // M28: the firm's wording for booking papers (here to keep the owner's sign-ins within the
  // per-account limit across the suite).
  await page.goto("/settings/buyers");
  const tpl = page.getByTestId("paper-templates");
  await expect(tpl.getByRole("heading", { name: "Booking papers" })).toBeVisible();
  const letter = tpl.getByTestId("tpl-allotment_letter");
  await expect(letter).toContainText("Built-in wording");
  const box = letter.getByLabel("Wording");
  await box.fill("Dear {{buyer.pan}}, welcome.");
  await letter.getByRole("button", { name: "Save wording" }).click();
  await expect(letter.getByText("Unknown placeholder: {{buyer.pan}}")).toBeVisible();
  await box.fill(
    "Dear {{buyer.name}},\n\nWelcome to {{project.name}}. Your flat is {{unit.number}}.",
  );
  await letter.getByRole("button", { name: "Save wording" }).click();
  await expect(tpl.getByTestId("tpl-allotment_letter")).toContainText("Your wording, version 1");

  expect(problems).toEqual([]);
});
