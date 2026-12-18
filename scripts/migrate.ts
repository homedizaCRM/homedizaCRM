import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { pgConnection } from "../src/lib/pg-connection";
import { requireEnv } from "./lib/db-admin";
import { setupJobSchema } from "./lib/jobs-schema";

/** Runs checked-in migrations as homediza_owner, then prepares the pg-boss schema and grants. */
export async function runMigrations(url = requireEnv("MIGRATION_DATABASE_URL")) {
  const pool = new pg.Pool({ ...pgConnection(url), max: 1, connectionTimeoutMillis: 30_000 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  } finally {
    await pool.end();
  }
  await setupJobSchema(url);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await runMigrations();
  console.log("Migrations applied.");
}
