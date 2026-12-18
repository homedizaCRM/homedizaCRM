import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

/**
 * E2E runs against a production build on port 3100 with its own database (homediza_e2e), reset and
 * seeded before the server starts. OTP emails go to .tmp/outbox.jsonl.
 * Set E2E_SKIP_BUILD=1 to reuse an existing .next build.
 */
if (existsSync(".env")) process.loadEnvFile(".env");

const PORT = 3100;
const DB = "homediza_e2e";
const withDb = (url: string | undefined) => {
  if (!url) return "";
  const u = new URL(url);
  u.pathname = `/${DB}`;
  return u.toString();
};

export const E2E_ENV = {
  APP_ENV: "test",
  APP_URL: `http://localhost:${PORT}`,
  DATABASE_URL: withDb(process.env.DATABASE_URL),
  AUTH_DATABASE_URL: withDb(process.env.AUTH_DATABASE_URL),
  MIGRATION_DATABASE_URL: withDb(process.env.MIGRATION_DATABASE_URL),
  EMAIL_PROVIDER: "outbox",
  SMS_PROVIDER: "outbox",
  STORAGE_PROVIDER: "disk",
  STORAGE_DISK_DIR: ".tmp/e2e-files",
  NEXT_TELEMETRY_DISABLED: "1",
};

const build = process.env.E2E_SKIP_BUILD ? "" : "pnpm build && ";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /mobile\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: `pnpm db:reset && ${build}pnpm start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    env: { ...process.env, ...E2E_ENV } as Record<string, string>,
    reuseExistingServer: false,
    timeout: 300_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
