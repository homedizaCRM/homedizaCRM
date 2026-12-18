import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema/index.ts",
  out: "./drizzle",
  casing: "snake_case",
  dbCredentials: {
    url:
      process.env.MIGRATION_DATABASE_URL ??
      "postgres://homediza_owner:owner@localhost:5432/homediza",
  },
  entities: { roles: false },
  strict: true,
  verbose: true,
});
