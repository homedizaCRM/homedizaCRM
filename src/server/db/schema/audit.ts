import { bigint, index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { pk, tenantId, tenantIsolation } from "./_helpers";

export const actorKind = pgEnum("actor_kind", ["user", "system", "webhook"]);

/**
 * Append-only. The app role holds INSERT and SELECT only, and triggers reject UPDATE, DELETE and
 * TRUNCATE. A BEFORE INSERT trigger chains each row to the previous row of the same tenant
 * (prev_hash -> hash), so any edit made with superuser access is detectable.
 */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: pk(),
    seq: bigint({ mode: "number" }).generatedAlwaysAsIdentity(),
    tenantId: tenantId(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    actorUserId: uuid(),
    actorKind: actorKind().notNull().default("user"),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text(),
    before: jsonb().$type<Record<string, unknown>>(),
    after: jsonb().$type<Record<string, unknown>>(),
    ip: text(),
    userAgent: text(),
    deviceId: text(),
    requestId: text(),
    prevHash: text(),
    hash: text(),
  },
  (t) => [
    index("audit_tenant_at_idx").on(t.tenantId, t.at),
    index("audit_tenant_entity_idx").on(t.tenantId, t.entityType, t.entityId),
    index("audit_tenant_actor_idx").on(t.tenantId, t.actorUserId),
    tenantIsolation(),
  ],
);
