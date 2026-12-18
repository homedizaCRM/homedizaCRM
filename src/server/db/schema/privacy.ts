import { integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";

/** Versioned privacy notice per tenant (DPDP Act s.5). Consents reference the version shown. */
export const privacyNotices = pgTable(
  "privacy_notices",
  {
    id: pk(),
    tenantId: tenantId(),
    version: integer().notNull(),
    body: text().notNull(),
    publishedAt: timestamp({ withTimezone: true }),
    createdBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("privacy_notices_tenant_version_uq").on(t.tenantId, t.version),
    tenantIsolation(),
  ],
);
