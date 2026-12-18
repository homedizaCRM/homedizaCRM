import path from "node:path";
import { defineConfig } from "vitest/config";

const alias = {
  "@": path.resolve(import.meta.dirname, "src"),
  "server-only": path.resolve(import.meta.dirname, "test/stubs/empty.ts"),
};

const dbProject = (name: string, include: string[]) => ({
  resolve: { alias },
  test: {
    name,
    include,
    environment: "node",
    globalSetup: ["test/setup/global-db.ts"],
    setupFiles: ["test/setup/env.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: { name: "unit", include: ["src/**/*.test.ts"], environment: "node" },
      },
      dbProject("db", ["test/db/**/*.test.ts"]),
      dbProject("isolation", ["test/isolation/**/*.test.ts"]),
    ],
  },
});
