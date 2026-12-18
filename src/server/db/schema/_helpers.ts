import { sql } from "drizzle-orm";
import { pgPolicy, timestamp, uuid } from "drizzle-orm/pg-core";
import { uuidv7 } from "@/lib/uuid";

export const pk = () =>
  uuid()
    .primaryKey()
    .$defaultFn(() => uuidv7());

export const tenantId = () => uuid().notNull();

export const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** SQL for "the tenant this transaction is bound to". NULL when unset, so policies fail closed. */
export const currentTenant = sql`app_current_tenant()`;
export const currentUser = sql`app_current_user()`;

/**
 * The one policy every tenant table carries. USING and WITH CHECK are identical, so rows can be
 * neither read nor written for another tenant. FORCE RLS is applied in the paired security migration.
 */
export const tenantIsolation = () =>
  pgPolicy("tenant_isolation", {
    as: "permissive",
    for: "all",
    using: sql`tenant_id = app_current_tenant()`,
    withCheck: sql`tenant_id = app_current_tenant()`,
  });
