/** Point every connection string at the throwaway test database. Shared by global setup and workers. */
export const TEST_DB = process.env.TEST_DATABASE_NAME ?? "homediza_test";

export function applyTestEnv() {
  try {
    process.loadEnvFile?.(".env");
  } catch {
    // CI provides env vars directly.
  }
  const swap = (name: string) => {
    const v = process.env[name];
    if (!v) return;
    const u = new URL(v);
    u.pathname = `/${TEST_DB}`;
    process.env[name] = u.toString();
  };
  swap("DATABASE_URL");
  swap("AUTH_DATABASE_URL");
  swap("MIGRATION_DATABASE_URL");
  Object.assign(process.env, {
    NODE_ENV: "test",
    APP_ENV: "test",
    EMAIL_PROVIDER: "outbox",
    SMS_PROVIDER: "outbox",
    KEY_PROVIDER: "local",
    STORAGE_PROVIDER: "disk",
    STORAGE_DISK_DIR: ".tmp/test-files",
  });
}
