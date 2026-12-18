/** Drops and recreates the local database, then migrates. `pnpm db:reset` seeds afterwards. */
import { dbNameFrom, dropDatabase, ensureRolesAndDatabase, requireEnv } from "./lib/db-admin";
import { runMigrations } from "./migrate";

if (process.env.APP_ENV !== "development" && process.env.APP_ENV !== "test") {
  console.error("Refusing to reset a database outside APP_ENV=development or test.");
  process.exit(1);
}
const dbName = dbNameFrom(requireEnv("MIGRATION_DATABASE_URL"));
await dropDatabase(dbName);
await ensureRolesAndDatabase(dbName);
await runMigrations();
console.log(`Database "${dbName}" recreated and migrated.`);
