/**
 * Add or remove a HomedizaCRM platform admin (ADR 0017). Runs as homediza_owner, never from the app:
 *   pnpm platform:admin you@example.com            add (the person must have signed up already)
 *   pnpm platform:admin you@example.com --remove   remove
 * Uses MIGRATION_DATABASE_URL and BLIND_INDEX_SECRET from .env (or .env.deploy via --env-file).
 */
import pg from "pg";
import { maskEmail, normalizeEmail } from "../src/lib/phone";
import { pgConnection } from "../src/lib/pg-connection";
import { blindIndexWith } from "../src/server/crypto/blind-index";
import { requireEnv } from "./lib/db-admin";

export async function setPlatformAdmin(email: string, remove = false, url?: string) {
  const hash = blindIndexWith(
    Buffer.from(requireEnv("BLIND_INDEX_SECRET"), "base64"),
    "platform",
    "email",
    normalizeEmail(email),
  );
  const c = new pg.Client({
    ...pgConnection(url ?? requireEnv("MIGRATION_DATABASE_URL")),
    connectionTimeoutMillis: 30_000,
  });
  await c.connect();
  try {
    const u = await c.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [hash]);
    const id = u.rows[0]?.id;
    if (!id)
      throw new Error(`No account for ${maskEmail(email)}. Sign up first, then run this again.`);
    if (remove) await c.query("DELETE FROM platform_admins WHERE user_id = $1", [id]);
    else
      await c.query("INSERT INTO platform_admins (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [
        id,
      ]);
    return id;
  } finally {
    await c.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const email = process.argv[2];
  const remove = process.argv.includes("--remove");
  if (!email || !email.includes("@")) {
    console.error("Usage: pnpm platform:admin <email> [--remove]");
    process.exit(1);
  }
  await setPlatformAdmin(email, remove);
  console.log(
    `${maskEmail(email)} ${remove ? "is no longer" : "is now"} a platform admin. Open /platform.`,
  );
}
