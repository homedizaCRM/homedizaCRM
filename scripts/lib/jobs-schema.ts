import { PgBoss } from "pg-boss";
import pg from "pg";
import { pgConnection } from "../../src/lib/pg-connection";
import { ALL_QUEUES, JOB_SCHEMA } from "../../src/server/jobs/queues";

/** Install or upgrade the pg-boss schema as the owner, create queues, then grant the app role DML only. */
export async function setupJobSchema(ownerUrl: string) {
  const boss = new PgBoss({
    ...pgConnection(ownerUrl),
    schema: JOB_SCHEMA,
    supervise: false,
    schedule: false,
  });
  boss.on("error", (e) => console.error("pg-boss:", e));
  await boss.start();
  for (const q of ALL_QUEUES) {
    const existing = await boss.getQueue(q);
    if (!existing) await boss.createQueue(q);
  }
  await boss.stop({ graceful: false });

  const c = new pg.Client({ ...pgConnection(ownerUrl), connectionTimeoutMillis: 30_000 });
  await c.connect();
  try {
    await c.query(`GRANT USAGE ON SCHEMA ${JOB_SCHEMA} TO homediza_app`);
    await c.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${JOB_SCHEMA} TO homediza_app`,
    );
    await c.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${JOB_SCHEMA} TO homediza_app`);
    await c.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${JOB_SCHEMA} TO homediza_app`);
  } finally {
    await c.end();
  }
}
