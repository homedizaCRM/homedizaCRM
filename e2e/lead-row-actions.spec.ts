import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("quick actions on a lead row: note, stage change and history without leaving the list", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "agent2@sabarmati.example.com");
  await page.goto("/leads");
  const row = page.locator("table tbody tr").first();
  const name = (await row.getByRole("link").first().textContent())!.trim();
  await row.getByRole("button", { name: `Quick actions for ${name}` }).click();

  const panel = page.getByTestId("lead-quick-panel");
  await expect(panel.getByRole("heading", { name })).toBeVisible();
  await expect(panel.getByTestId("lead-quick-history")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Add follow-up" })).toBeVisible();

  await panel.getByLabel("Quick note").fill("Asked for the brochure, call Sunday");
  await panel.getByRole("button", { name: "Save note" }).click();
  await expect(panel.getByText("Note saved.")).toBeVisible();
  await expect(
    panel.getByTestId("lead-quick-history").getByText("Asked for the brochure, call Sunday"),
  ).toBeVisible();

  const stage = panel.getByLabel("Stage");
  const current = await stage.inputValue();
  const other = await stage
    .locator("option")
    .evaluateAll(
      (opts, cur) =>
        (opts as HTMLOptionElement[]).find(
          (o) => o.value !== cur && !/lost|won|booked/i.test(o.text),
        )?.value,
      current,
    );
  await stage.selectOption(other!);
  const otherName = (await stage.locator(`option[value="${other}"]`).textContent())!.trim();
  await panel.getByRole("button", { name: "Change stage" }).click();
  await expect(panel.getByText("Stage changed.")).toBeVisible();
  await expect(
    panel.getByTestId("lead-quick-history").getByText(`→ ${otherName}`, { exact: false }).first(),
  ).toBeVisible();

  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/\/leads(\?.*)?$/);
  expect(problems).toEqual([]);
});
