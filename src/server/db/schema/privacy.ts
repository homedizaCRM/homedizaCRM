import {
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import {
  DATA_REQUEST_CHANNELS,
  DATA_REQUEST_KINDS,
  DATA_REQUEST_STATUSES,
} from "@/lib/data-requests";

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

export const dataRequestKind = pgEnum("data_request_kind", DATA_REQUEST_KINDS);
export const dataRequestChannel = pgEnum("data_request_channel", DATA_REQUEST_CHANNELS);
export const dataRequestStatus = pgEnum("data_request_status", DATA_REQUEST_STATUSES);

/**
 * DPDP access, correction and erasure requests (M9). The person is identified by the contact the
 * firm holds (found by phone or email hash); no identifier is stored here in plaintext.
 */
export const dataRequests = pgTable(
  "data_requests",
  {
    id: pk(),
    tenantId: tenantId(),
    kind: dataRequestKind().notNull(),
    channel: dataRequestChannel().notNull(),
    status: dataRequestStatus().notNull().default("open"),
    /** Null when nothing matched: the request is still recorded and answered. */
    contactId: uuid(),
    receivedOn: date({ mode: "string" }).notNull(),
    dueOn: date({ mode: "string" }).notNull(),
    /** What the person asked for, in the firm's words (no Aadhaar, phone or email). */
    details: text(),
    resolution: text(),
    resolvedAt: timestamp({ withTimezone: true }),
    resolvedBy: uuid(),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("data_requests_tenant_status_idx").on(t.tenantId, t.status, t.dueOn),
    index("data_requests_contact_idx").on(t.tenantId, t.contactId),
    tenantIsolation(),
  ],
);
