import { afterAll } from "vitest";
import { applyTestEnv } from "./test-env";

applyTestEnv();

// Every DB test file: stop the pg-boss sender started by tenant creation.
afterAll(async () => {
  const { stopJobs } = await import("@/server/jobs/boss");
  await stopJobs();
});
