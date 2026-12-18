import pg from "pg";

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
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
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
 */
export async function ensureRolesAndDatabase(dbName: string) {
  const owner = requireEnv("DB_OWNER_PASSWORD");
  const app = requireEnv("DB_APP_PASSWORD");
  const auth = requireEnv("DB_AUTH_PASSWORD");
  await withAdmin(async (c) => {
    const roles: [string, string, string][] = [
      ["homediza_owner", owner, "LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOREPLICATION"],
      [
        "homediza_app",
        app,
        "LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION NOINHERIT",
      ],
      [
        "homediza_auth",
        auth,
        "LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION NOINHERIT",
      ],
    ];
    for (const [name, pw, attrs] of roles) {
      const exists = await c.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [name]);
      const verb = exists.rowCount ? "ALTER" : "CREATE";
      await c.query(`${verb} ROLE ${ident(name)} WITH ${attrs} PASSWORD ${literal(pw)}`);
    }
    const db = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (!db.rowCount) await c.query(`CREATE DATABASE ${ident(dbName)} OWNER homediza_owner`);
    await c.query(`REVOKE ALL ON DATABASE ${ident(dbName)} FROM PUBLIC`);
    await c.query(`GRANT CONNECT ON DATABASE ${ident(dbName)} TO homediza_app, homediza_auth`);
  });
  // Lock down the public schema inside the new database.
  const adminUrl = new URL(requireEnv("DATABASE_ADMIN_URL"));
  adminUrl.pathname = `/${dbName}`;
  await withAdmin(async (c) => {
    await c.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await c.query("ALTER SCHEMA public OWNER TO homediza_owner");
    await c.query("GRANT USAGE ON SCHEMA public TO homediza_app, homediza_auth");
  }, adminUrl.toString());
}

export async function dropDatabase(dbName: string) {
  await withAdmin(async (c) => {
    await c.query(`DROP DATABASE IF EXISTS ${ident(dbName)} WITH (FORCE)`);
  });
}
