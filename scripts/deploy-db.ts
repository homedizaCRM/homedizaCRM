/**
 * Prepare a remote database (Supabase, RDS) from your machine:
 *   pnpm deploy:db            roles + migrations
 *   pnpm deploy:db --seed     ...and the fictional sample firm (APP_ENV=demo only)
 *   PLATFORM_ADMIN_EMAIL=you@example.com pnpm deploy:db   ...and make that signed-up user staff
 * Reads .env.deploy (never committed). Migrations run as homediza_owner, never from Vercel.
 */
import { spawnSync } from "node:child_process";
import {
  canLogin,
  dbNameFrom,
  ensureRolesAndDatabase,
  requireEnv,
  withAdmin,
} from "./lib/db-admin";
import { runMigrations } from "./migrate";
import { setPlatformAdmin } from "./platform-admin";
import { maskEmail } from "../src/lib/phone";
import { describeCertText, normalizePem } from "../src/lib/pg-connection";

/**
 * Supabase shortcut: with SUPABASE_PROJECT_REF, SUPABASE_POOLER_HOST and SUPABASE_DB_PASSWORD set,
 * build the four connection URLs (session pooler, port 5432) instead of typing them.
 */
function fillSupabaseUrls() {
  const ref = process.env.SUPABASE_PROJECT_REF?.trim();
  const host = process.env.SUPABASE_POOLER_HOST?.trim();
  const adminPw = process.env.SUPABASE_DB_PASSWORD;
  if (!ref || !host || !adminPw) return;
  const url = (role: string, pw: string) =>
    `postgresql://${role}.${ref}:${encodeURIComponent(pw)}@${host}:5432/postgres`;
  process.env.DATABASE_ADMIN_URL ??= url("postgres", adminPw);
  process.env.MIGRATION_DATABASE_URL ??= url("homediza_owner", requireEnv("DB_OWNER_PASSWORD"));
  process.env.DATABASE_URL ??= url("homediza_app", requireEnv("DB_APP_PASSWORD"));
  process.env.AUTH_DATABASE_URL ??= url("homediza_auth", requireEnv("DB_AUTH_PASSWORD"));
}
fillSupabaseUrls();

const appEnv = requireEnv("APP_ENV");
if (!["demo", "staging", "production"].includes(appEnv)) {
  console.error(
    `deploy:db is for deployed databases; APP_ENV is "${appEnv}". Use pnpm db:reset locally.`,
  );
  process.exit(1);
}
if (!normalizePem(process.env.DATABASE_CA_CERT ?? "")) {
  console.error(
    `DATABASE_CA_CERT is missing or is not a certificate (${describeCertText(process.env.DATABASE_CA_CERT)}). ` +
      "Open the .crt file with Notepad or TextEdit and paste all of it, including the BEGIN and END lines.",
  );
  process.exit(1);
}

/**
 * A pooler may need a moment to see a new role. Try a few times (well under Supabase's limit of
 * 10 failed logins in 150 s), and if it still fails, print facts that help, never secrets.
 */
async function waitForOwnerLogin() {
  const url = requireEnv("MIGRATION_DATABASE_URL");
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (await canLogin(url)) {
      console.log("Owner role can sign in.");
      return;
    }
    console.log(`Owner role cannot sign in yet (attempt ${attempt} of 5).`);
    if (attempt < 5) await new Promise((r) => setTimeout(r, 20_000));
  }
  await withAdmin(async (c) => {
    const enc = await c.query<{ password_encryption: string }>("SHOW password_encryption");
    console.log(`password_encryption: ${enc.rows[0]?.password_encryption}`);
    const r = await c.query(
      "SELECT rolname, rolcanlogin, rolvaliduntil FROM pg_roles WHERE rolname LIKE 'homediza_%' ORDER BY 1",
    );
    console.table(r.rows);
    try {
      const a = await c.query("SELECT * FROM pgbouncer.get_auth($1)", ["homediza_owner"]);
      const secret = Object.values(a.rows[0] ?? {})[1];
      const kind =
        typeof secret !== "string"
          ? "no password"
          : secret.startsWith("SCRAM-SHA-256")
            ? "SCRAM password"
            : secret.startsWith("md5")
              ? "md5 password"
              : "other";
      console.log(`pooler sees homediza_owner: ${a.rowCount ? kind : "no row"}`);
    } catch (e) {
      console.log(`pooler auth lookup failed: ${e instanceof Error ? e.message : "unknown"}`);
    }
  });
  console.error("The owner role still cannot sign in through the pooler. See the facts above.");
  process.exit(1);
}

const dbName = dbNameFrom(requireEnv("MIGRATION_DATABASE_URL"));
await ensureRolesAndDatabase(dbName);
console.log(`Roles ready in database "${dbName}".`);
await waitForOwnerLogin();
await runMigrations();
console.log("Migrations applied.");

// Optional: make one signed-up person Homediza staff (the /platform view). Owner role only.
const staff = process.env.PLATFORM_ADMIN_EMAIL?.trim();
if (staff) {
  if (!/^[^\s@]{1,64}@[^\s@]{1,255}$/.test(staff)) {
    console.error("::error::The staff email does not look like an email address.");
    process.exit(1);
  }
  try {
    await setPlatformAdmin(staff);
    console.log(`${maskEmail(staff)} is now Homediza staff: sign in and open /platform.`);
  } catch {
    console.error(
      `::error::No account for ${maskEmail(staff)} on this site yet. Sign up there with that email first, then run this again.`,
    );
    process.exit(1);
  }
}

if (process.argv.includes("--seed")) {
  // The seed reads the same settings, including the URLs built above, from this process.
  const r = spawnSync(
    "pnpm",
    ["exec", "tsx", "--conditions=react-server", "--env-file=.env.deploy", "scripts/seed.ts"],
    { stdio: "inherit" },
  );
  process.exit(r.status ?? 1);
}
