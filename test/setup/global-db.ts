import { dropDatabase, ensureRolesAndDatabase } from "../../scripts/lib/db-admin";
import { runMigrations } from "../../scripts/migrate";
import { applyTestEnv, TEST_DB } from "./test-env";

/** Fresh database per run: create roles, recreate the test DB, apply every checked-in migration. */
export default async function setup() {
  applyTestEnv();
  await dropDatabase(TEST_DB);
  await ensureRolesAndDatabase(TEST_DB);
  await runMigrations(process.env.MIGRATION_DATABASE_URL!);
}
