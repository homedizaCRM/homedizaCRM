import pg from "pg";
import { pgConnection } from "../../src/lib/pg-connection";

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see .env.example)`);
  return v;
}

export function dbNameFrom(url: string): string {
  return new URL(url).pathname.replace(/^\//, "");
}

export async function withAdmin<T>(
  fn: (c: pg.Client) => Promise<T>,
  url = requireEnv("DATABASE_ADMIN_URL"),
) {
  const c = new pg.Client({ ...pgConnection(url), connectionTimeoutMillis: 30_000 });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** One login attempt; true if the role can connect with this URL. */
export async function canLogin(url: string | undefined): Promise<boolean> {
  if (!url) return false;
  const c = new pg.Client({ ...pgConnection(url), connectionTimeoutMillis: 30_000 });
  try {
    await c.connect();
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`unsafe identifier: ${s}`);
  return `"${s}"`;
};
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * Create (or update) the three login roles and the database. Safe to re-run.
 * The app and auth roles can never bypass RLS and own nothing.
 *
 * Two layouts:
 * - dedicated (local, RDS): our own database, owned by homediza_owner, locked down from PUBLIC.
 * - shared (database name "postgres", e.g. Supabase): the provider's database. We only grant
 *   our roles what they need and never change the provider's database or schema settings.
 */
export async function ensureRolesAndDatabase(dbName: string) {
  const owner = requireEnv("DB_OWNER_PASSWORD");
  const app = requireEnv("DB_APP_PASSWORD");
  const auth = requireEnv("DB_AUTH_PASSWORD");
  const shared = dbName === "postgres";
  await withAdmin(async (c) => {
    const roles: [string, string, string, string | undefined][] = [
      [
        "homediza_owner",
        owner,
        "LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOREPLICATION",
        process.env.MIGRATION_DATABASE_URL,
      ],
      [
        "homediza_app",
        app,
        "LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION NOINHERIT",
        process.env.DATABASE_URL,
      ],
      [
        "homediza_auth",
        auth,
        "LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION NOINHERIT",
        process.env.AUTH_DATABASE_URL,
      ],
    ];
    for (const [name, pw, attrs, url] of roles) {
      const found = await c.query<{
        rolsuper: boolean;
        rolbypassrls: boolean;
        rolreplication: boolean;
      }>("SELECT rolsuper, rolbypassrls, rolreplication FROM pg_roles WHERE rolname = $1", [name]);
      const existing = found.rows[0];
      if (!existing) {
        await c.query(`CREATE ROLE ${ident(name)} WITH ${attrs} PASSWORD ${literal(pw)}`);
        continue;
      }
      // Hosted admins (Supabase, RDS) are not superusers and may not restate SUPERUSER, BYPASSRLS
      // or REPLICATION, so check those and refuse instead of silently continuing.
      if (existing.rolsuper || existing.rolbypassrls || existing.rolreplication) {
        throw new Error(
          `Role ${name} has SUPERUSER, BYPASSRLS or REPLICATION. Remove it before continuing.`,
        );
      }
      const safe = attrs.replace(/\b(NOSUPERUSER|NOBYPASSRLS|NOREPLICATION)\b\s*/g, "").trim();
      // Re-setting an unchanged password gives it a new salt, which connection poolers that cache
      // credentials (Supabase Supavisor) reject for a while. Only set it when login fails.
      const keep = await canLogin(url);
      await c.query(
        `ALTER ROLE ${ident(name)} WITH ${safe}${keep ? "" : ` PASSWORD ${literal(pw)}`}`,
      );
    }
    if (shared) {
      await c.query(`GRANT CONNECT, CREATE ON DATABASE ${ident(dbName)} TO homediza_owner`);
      await c.query(`GRANT CONNECT ON DATABASE ${ident(dbName)} TO homediza_app, homediza_auth`);
      return;
    }
    const db = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (!db.rowCount) await c.query(`CREATE DATABASE ${ident(dbName)} OWNER homediza_owner`);
    await c.query(`REVOKE ALL ON DATABASE ${ident(dbName)} FROM PUBLIC`);
    await c.query(`GRANT CONNECT ON DATABASE ${ident(dbName)} TO homediza_app, homediza_auth`);
  });
  const adminUrl = new URL(requireEnv("DATABASE_ADMIN_URL"));
  adminUrl.pathname = `/${dbName}`;
  await withAdmin(async (c) => {
    if (shared) {
      await c.query("GRANT USAGE, CREATE ON SCHEMA public TO homediza_owner");
    } else {
      // Lock down the public schema inside our own database.
      await c.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
      await c.query("ALTER SCHEMA public OWNER TO homediza_owner");
    }
    await c.query("GRANT USAGE ON SCHEMA public TO homediza_app, homediza_auth");
  }, adminUrl.toString());
}

export async function dropDatabase(dbName: string) {
  await withAdmin(async (c) => {
    await c.query(`DROP DATABASE IF EXISTS ${ident(dbName)} WITH (FORCE)`);
  });
}
