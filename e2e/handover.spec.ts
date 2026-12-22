import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("lead handover: cover a colleague's leave, then bring their leads back", async ({ page }) => {
  const problems = watchConsole(page);
  await signInToToday(page, "admin@sabarmati.example.com");
  await page.goto("/team?tab=handover");
  await expect(page.getByRole("heading", { name: "Hand over leads" })).toBeVisible();
  // A rerun may find last run's cover still going: bring it back first.
  const running = page.getByTestId("handover-return-now");
  while (await running.first().isVisible()) {
    await running.first().click();
    await page.waitForLoadState("networkidle");
  }

  const from = page.getByTestId("handover-from");
  const pooja = await from.locator("option", { hasText: "Pooja Trivedi" }).getAttribute("value");
  await from.selectOption(pooja!);
  await page.waitForURL(/from=/);
  const counts = page.getByTestId("handover-counts");
  await expect(counts).toContainText("Open leads");
  const n = Number(await counts.locator("dd").first().textContent());
  expect(n).toBeGreaterThan(0);

  await page.getByTestId("handover-kind-leave").check();
  await page.getByTestId("handover-split-one").check();
  await page.getByTestId("handover-one").selectOption({
    label: (await page
      .getByTestId("handover-one")
      .locator("option", { hasText: "Arjun Desai" })
      .textContent())!,
  });
  await page.getByTestId("handover-submit").click();
  await expect(page.getByTestId("handover-done")).toContainText(`Done. ${n} leads`);

  // The history shows the cover running; bring it back now.
  await page.reload();
  const row = page.getByTestId("handover-row").filter({ hasText: "Pooja Trivedi" }).first();
  await expect(row).toContainText("Covering");
  await expect(row).toContainText(`Arjun Desai: ${n}`);
  await row.getByTestId("handover-return-now").click();
  await expect(row).toContainText("Back");
  await expect(row).toContainText(`${n} returned`);
  expect(problems).toEqual([]);
});
