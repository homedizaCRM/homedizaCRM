/**
 * Prepare a remote database (Supabase, RDS) from your machine:
 *   pnpm deploy:db            roles + migrations
 *   pnpm deploy:db --seed     ...and the fictional sample firm (APP_ENV=demo only)
 * Reads .env.deploy (never committed). Migrations run as homediza_owner, never from Vercel.
 */
import { spawnSync } from "node:child_process";
import { dbNameFrom, ensureRolesAndDatabase, requireEnv } from "./lib/db-admin";
import { runMigrations } from "./migrate";
import { describeCertText, normalizePem } from "../src/lib/pg-connection";

/**
 * Supabase shortcut: with SUPABASE_PROJECT_REF, SUPABASE_POOLER_HOST and SUPABASE_DB_PASSWORD set,
 * build the four connection URLs (session pooler, port 5432) instead of typing them.
 */
function fillSupabaseUrls() {
  const ref = process.env.SUPABASE_PROJECT_REF?.trim();
  const host = process.env.SUPABASE_POOLER_HOST?.trim();
  const adminPw = process.env.SUPABASE_DB_PASSWORD;
  if (!ref || !host || !adminPw) return;
  const url = (role: string, pw: string) =>
    `postgresql://${role}.${ref}:${encodeURIComponent(pw)}@${host}:5432/postgres`;
  process.env.DATABASE_ADMIN_URL ??= url("postgres", adminPw);
  process.env.MIGRATION_DATABASE_URL ??= url("homediza_owner", requireEnv("DB_OWNER_PASSWORD"));
  process.env.DATABASE_URL ??= url("homediza_app", requireEnv("DB_APP_PASSWORD"));
  process.env.AUTH_DATABASE_URL ??= url("homediza_auth", requireEnv("DB_AUTH_PASSWORD"));
}
fillSupabaseUrls();

const appEnv = requireEnv("APP_ENV");
if (!["demo", "staging", "production"].includes(appEnv)) {
  console.error(
    `deploy:db is for deployed databases; APP_ENV is "${appEnv}". Use pnpm db:reset locally.`,
  );
  process.exit(1);
}
if (!normalizePem(process.env.DATABASE_CA_CERT ?? "")) {
  console.error(
    `DATABASE_CA_CERT is missing or is not a certificate (${describeCertText(process.env.DATABASE_CA_CERT)}). ` +
      "Open the .crt file with Notepad or TextEdit and paste all of it, including the BEGIN and END lines.",
  );
  process.exit(1);
}

const dbName = dbNameFrom(requireEnv("MIGRATION_DATABASE_URL"));
await ensureRolesAndDatabase(dbName);
console.log(`Roles ready in database "${dbName}".`);
await runMigrations();
console.log("Migrations applied.");

if (process.argv.includes("--seed")) {
  // The seed reads the same settings, including the URLs built above, from this process.
  const r = spawnSync(
    "pnpm",
    ["exec", "tsx", "--conditions=react-server", "--env-file=.env.deploy", "scripts/seed.ts"],
    { stdio: "inherit" },
  );
  process.exit(r.status ?? 1);
}
