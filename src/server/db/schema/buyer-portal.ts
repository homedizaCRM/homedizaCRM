/**
 * M20 buyer portal.
 *
 * `buyer_portal_links`: one secret link per booking (a new one only after the old is switched off).
 * The token is `<tenantId>.<secret>`; a blind index finds it and an encrypted copy lets staff copy
 * it again. Wrong answers are counted on the link, which locks for a while after too many.
 *
 * `buyer_portal_codes`: emailed one-time codes, stored only as a keyed hash.
 *
 * `buyer_portal_sessions`: a buyer signed in on one device; the cookie holds the session id and a
 * secret, stored only as a keyed hash. No personal data in any of the three tables.
 */
import { index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const buyerPortalLinks = pgTable(
  "buyer_portal_links",
  {
    id: pk(),
    tenantId: tenantId(),
    bookingId: uuid().notNull(),
    tokenHash: text().notNull(),
    tokenEnc: text().notNull(),
    createdBy: uuid().notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    revokedBy: uuid(),
    failedChecks: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    lastOpenedAt: timestamp({ withTimezone: true }),
    signInCount: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("buyer_portal_links_booking_idx").on(t.tenantId, t.bookingId), tenantIsolation()],
);

export const buyerPortalCodes = pgTable(
  "buyer_portal_codes",
  {
    id: pk(),
    tenantId: tenantId(),
    linkId: uuid().notNull(),
    codeHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("buyer_portal_codes_link_idx").on(t.tenantId, t.linkId), tenantIsolation()],
);

export const buyerPortalSessions = pgTable(
  "buyer_portal_sessions",
  {
    id: pk(),
    tenantId: tenantId(),
    linkId: uuid().notNull(),
    secretHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("buyer_portal_sessions_link_idx").on(t.tenantId, t.linkId), tenantIsolation()],
);
