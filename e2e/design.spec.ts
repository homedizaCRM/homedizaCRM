import { expect, test } from "@playwright/test";
import { watchConsole } from "./helpers";

test("design system page renders tokens and components with a strict CSP", async ({ page }) => {
  const problems = watchConsole(page);
  const res = await page.goto("/design");
  expect(res?.headers()["content-security-policy"]).toContain("'strict-dynamic'");
  expect(res?.headers()["content-security-policy"]).not.toContain("unsafe-eval");
  await expect(page.getByRole("heading", { level: 1, name: "Design system" })).toBeVisible();
  await expect(page.getByText("#0B3D35")).toBeVisible();
  await expect(page.getByText("₹1.85 – 2.72 Cr").first()).toBeVisible();
  await page.getByRole("button", { name: "Open dialog" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(problems).toEqual([]);
});
