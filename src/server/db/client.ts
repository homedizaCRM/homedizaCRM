import "server-only";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { isUuid } from "@/lib/uuid";
import { pgConnection } from "@/lib/pg-connection";
import { env } from "@/server/env";
import * as schema from "./schema";

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type Pools = { app?: { pool: pg.Pool; db: Db }; auth?: { pool: pg.Pool; db: Db } };
const g = globalThis as unknown as { __hdzPools?: Pools };
const pools: Pools = (g.__hdzPools ??= {});

/**
 * The RLS-bound app connection. Private to this module: business code gets a transaction from
 * withTenant()/withUser(), never this handle (enforced by ESLint).
 */
function appDb(): Db {
  if (!pools.app) {
    const pool = new pg.Pool({
      ...pgConnection(env().DATABASE_URL, env().DATABASE_CA_CERT),
      max: env().DB_POOL_MAX,
      application_name: "homediza-app",
    });
    pools.app = { pool, db: drizzle(pool, { schema, casing: "snake_case" }) };
  }
  return pools.app.db;
}

/** Connection for the global identity tables only (Better Auth, MFA, platform keys). */
export function authDb(): Db {
  if (!pools.auth) {
    const pool = new pg.Pool({
      ...pgConnection(env().AUTH_DATABASE_URL, env().DATABASE_CA_CERT),
      max: Math.min(5, env().DB_POOL_MAX),
      application_name: "homediza-auth",
    });
    pools.auth = { pool, db: drizzle(pool, { schema, casing: "snake_case" }) };
  }
  return pools.auth.db;
}

export type TenantScope = { tenantId: string; userId?: string | null };

/**
 * Run fn in a transaction bound to one tenant. `set_config(..., true)` is transaction-local, so a
 * pooled connection can never carry a tenant into the next request. RLS does the rest.
 */
export async function withTenant<T>(scope: TenantScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!isUuid(scope.tenantId)) throw new Error("withTenant: invalid tenant id");
  if (scope.userId && !isUuid(scope.userId)) throw new Error("withTenant: invalid user id");
  return appDb().transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.tenant_id', ${scope.tenantId}, true), set_config('app.user_id', ${scope.userId ?? ""}, true)`,
    );
    return fn(tx);
  });
}

/**
 * Run fn bound to a user but no tenant. RLS then exposes only that user's own memberships and the
 * firms they belong to (for the tenant switcher), and no business rows.
 */
export async function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!isUuid(userId)) throw new Error("withUser: invalid user id");
  return appDb().transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}

/** Rate-limit buckets live in a global table with no business data; this is the only unscoped use. */
export function rateLimitDb(): Db {
  return appDb();
}

export async function closePools() {
  await Promise.all([pools.app?.pool.end(), pools.auth?.pool.end()]);
  delete pools.app;
  delete pools.auth;
}

/** Time five `select 1` round trips on the app pool (reads no table). For /api/health/db only. */
export async function measureRoundTrips(): Promise<number[]> {
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    await appDb().execute(sql`select 1`);
    times.push(Math.round((performance.now() - t) * 10) / 10);
  }
  return times;
}
