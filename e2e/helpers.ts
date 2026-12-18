import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { generate } from "otplib";
import { SEED_TOTP_SECRET } from "../scripts/seed-data";

type OutboxEntry = {
  kind: "email" | "sms";
  to: string;
  subject?: string;
  text: string;
  at: string;
};

async function outbox(): Promise<OutboxEntry[]> {
  try {
    const raw = await readFile(path.join(process.cwd(), ".tmp", "outbox.jsonl"), "utf8");
    return raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as OutboxEntry);
  } catch {
    return [];
  }
}

/** Wait for the newest email to `to` sent after `since`. */
export async function waitForEmail(
  to: string,
  since: number,
  subject?: RegExp,
): Promise<OutboxEntry> {
  let found: OutboxEntry | undefined;
  await expect
    .poll(
      async () => {
        found = (await outbox())
          .filter(
            (e) =>
              e.kind === "email" &&
              e.to.toLowerCase() === to.toLowerCase() &&
              Date.parse(e.at) >= since &&
              (!subject || subject.test(e.subject ?? "")),
          )
          .at(-1);
        return Boolean(found);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}

/** Current TOTP for the seeded owner/admin. */
export async function seedTotp(): Promise<string> {
  return generate({ secret: SEED_TOTP_SECRET });
}

export async function totpFor(secret: string): Promise<string> {
  return generate({ secret });
}

/** Sign in with an email OTP. Leaves the page wherever the app sends it next. */
export async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Work email").fill(email);
  const since = Date.now() - 1000;
  await page.getByRole("button", { name: "Send code" }).click();
  const mail = await waitForEmail(email, since, /sign-in code/);
  const code = mail.text.match(/\b(\d{6})\b/)?.[1];
  expect(code, "OTP in email").toBeTruthy();
  await page.getByLabel("6-digit code").fill(code!);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Sign in and pass the 2FA step with the seed TOTP secret. */
export async function signInWithMfa(page: Page, email: string) {
  await signIn(page, email);
  await page.waitForURL((u) => u.pathname === "/mfa");
  await page.getByLabel("Code or backup code").fill(await seedTotp());
  await page.getByRole("button", { name: "Verify" }).click();
  await page.waitForURL((u) => u.pathname === "/today");
}

/** Collect CSP violations and page errors; assert none at the end of a test. */
export function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text()))
      problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}
