import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Cookie, type Page } from "@playwright/test";
import { generate } from "otplib";
import { SEED_DEV_PASSWORD, SEED_TOTP_SECRET } from "../scripts/seed-data";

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

const LAST_TOTP = path.join(process.cwd(), ".tmp", "e2e-last-totp");

/**
 * A TOTP for the seeded owner/admin that no earlier test has used. The server
 * rejects a replayed code, so when two specs sign in within one 30 s window we
 * wait for the next one.
 */
export async function seedTotp(): Promise<string> {
  const last = await readFile(LAST_TOTP, "utf8").catch(() => "");
  let code = await generate({ secret: SEED_TOTP_SECRET });
  while (code === last) {
    await new Promise((r) => setTimeout(r, 1000));
    code = await generate({ secret: SEED_TOTP_SECRET });
  }
  await mkdir(path.dirname(LAST_TOTP), { recursive: true });
  await writeFile(LAST_TOTP, code);
  return code;
}

export async function totpFor(secret: string): Promise<string> {
  return generate({ secret });
}

/**
 * Sessions signed in during this run, per email. The suite runs in one worker, so each sample
 * account types its password once and later tests reuse its session cookies. That keeps a full run
 * well under the per-account and per-IP sign-in limits (which stay as they are). A worker restarts
 * after a failure and starts with no saved sessions; a session that stopped working is dropped and
 * the test signs in again.
 */
const sessions = new Map<string, Cookie[]>();

/**
 * Sign in with email and password. Leaves the page wherever the app sends it next.
 * With the sample password, a session from an earlier test is reused (the page opens Today);
 * pass `{ fresh: true }` to test the sign-in form itself.
 */
export async function signIn(
  page: Page,
  email: string,
  password = SEED_DEV_PASSWORD,
  opts: { fresh?: boolean } = {},
) {
  const reuse = password === SEED_DEV_PASSWORD && !opts.fresh;
  const saved = reuse ? sessions.get(email) : undefined;
  if (saved) {
    await page.context().clearCookies();
    await page.context().addCookies(saved);
    await page.goto("/today");
    if (new URL(page.url()).pathname === "/today") return;
    sessions.delete(email);
    await page.context().clearCookies();
  }
  await page.goto("/sign-in");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (!reuse) return;
  // Keep the session once the app has let us in (callers still check where they landed).
  try {
    await page.waitForURL((u) => u.pathname !== "/sign-in", { timeout: 15_000 });
    sessions.set(email, await page.context().cookies());
  } catch {
    // Not signed in: nothing to keep; the caller's own checks report why.
  }
}

/** Create a new account from the sign-up page. */
export async function signUp(
  page: Page,
  email: string,
  name: string,
  password = SEED_DEV_PASSWORD,
) {
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
}

/** Sign in and pass the 2FA step with the seed TOTP secret. */
/** Sign in and land on Today. Two-step sign-in is parked (MFA_MODE=off, ADR 0015): no code step. */
export async function signInToToday(page: Page, email: string, opts: { fresh?: boolean } = {}) {
  await signIn(page, email, SEED_DEV_PASSWORD, opts);
  await page.waitForURL((u) => u.pathname === "/today");
}

/** Collect CSP violations and page errors; assert none at the end of a test. */
export function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text()))
      problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(`${e.message} @ ${page.url()}`));
  return problems;
}

/** Wait for the newest SMS to `to` (E.164) sent after `since`. */
export async function waitForSms(to: string, since: number): Promise<OutboxEntry> {
  let found: OutboxEntry | undefined;
  await expect
    .poll(
      async () => {
        found = (await outbox())
          .filter((e) => e.kind === "sms" && e.to === to && Date.parse(e.at) >= since)
          .at(-1);
        return Boolean(found);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}
