import { dbNameFrom, ensureRolesAndDatabase, requireEnv } from "./lib/db-admin";

const dbName = dbNameFrom(requireEnv("MIGRATION_DATABASE_URL"));
await ensureRolesAndDatabase(dbName);
console.log(`Roles ready; database "${dbName}" owned by homediza_owner.`);
