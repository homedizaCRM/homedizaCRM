/**
 * Prepare a remote database (Supabase, RDS) from your machine:
 *   pnpm deploy:db            roles + migrations
 *   pnpm deploy:db --seed     ...and the fictional sample firm (APP_ENV=demo only)
 * Reads .env.deploy (never committed). Migrations run as homediza_owner, never from Vercel.
 */
import { spawnSync } from "node:child_process";
import { dbNameFrom, ensureRolesAndDatabase, requireEnv } from "./lib/db-admin";
import { runMigrations } from "./migrate";

const appEnv = requireEnv("APP_ENV");
if (!["demo", "staging", "production"].includes(appEnv)) {
  console.error(
    `deploy:db is for deployed databases; APP_ENV is "${appEnv}". Use pnpm db:reset locally.`,
  );
  process.exit(1);
}
if (!process.env.DATABASE_CA_CERT?.trim()) {
  console.error("Set DATABASE_CA_CERT in .env.deploy so the connection is verified over TLS.");
  process.exit(1);
}

const dbName = dbNameFrom(requireEnv("MIGRATION_DATABASE_URL"));
await ensureRolesAndDatabase(dbName);
console.log(`Roles ready in database "${dbName}".`);
await runMigrations();
console.log("Migrations applied.");

if (process.argv.includes("--seed")) {
  const r = spawnSync(
    "pnpm",
    ["exec", "tsx", "--conditions=react-server", "--env-file=.env.deploy", "scripts/seed.ts"],
    { stdio: "inherit" },
  );
  process.exit(r.status ?? 1);
}
