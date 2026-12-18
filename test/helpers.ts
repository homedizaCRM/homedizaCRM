import pg from "pg";
import { TEST_DB } from "./setup/test-env";

/** Superuser connection for test setup and for checking rows behind RLS. Never used by app code. */
export function adminClient() {
  const u = new URL(process.env.DATABASE_ADMIN_URL!);
  u.pathname = `/${TEST_DB}`;
  return new pg.Client({ connectionString: u.toString() });
}

export async function asAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = adminClient();
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** A raw connection as the app role, for SQL-level isolation checks. */
export async function asAppRole<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

import { readFile } from "node:fs/promises";
import path from "node:path";

type OutboxEntry = {
  kind: "email" | "sms";
  to: string;
  subject?: string;
  text: string;
  at: string;
};

export async function readOutbox(): Promise<OutboxEntry[]> {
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

/** Test-only password shared by users created in tests. */
export const TEST_PASSWORD = "correct-horse-battery-staple";

/** The newest email to `to` in the dev outbox. */
export async function lastEmailFor(to: string): Promise<OutboxEntry | undefined> {
  return (await readOutbox()).filter((e) => e.to.toLowerCase() === to.toLowerCase()).at(-1);
}
