/**
 * Global identity tables. No tenant_id: they hold no business data.
 * Better Auth reads and writes these through the `homediza_auth` role.
 * Login email and phone are never stored in plaintext: `email` / `phone_number` hold a blind index
 * (HMAC) used for lookups, and `*_enc` hold AES-256-GCM ciphertext (see src/server/auth/adapter.ts).
 */
import { bigint, boolean, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, updatedAt } from "./_helpers";

export const users = pgTable("users", {
  id: pk(),
  name: text().notNull().default(""),
  email: text().notNull().unique(),
  emailEnc: text(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  phoneNumber: text().unique(),
  phoneNumberEnc: text(),
  phoneNumberVerified: boolean().notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const authSessions = pgTable("auth_sessions", {
  id: pk(),
  token: text().notNull().unique(),
  userId: uuid()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  ipAddress: text(),
  userAgent: text(),
  activeTenantId: uuid(),
  mfaVerifiedAt: timestamp({ withTimezone: true }),
  lastActiveAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const authAccounts = pgTable("auth_accounts", {
  id: pk(),
  accountId: text().notNull(),
  providerId: text().notNull(),
  userId: uuid()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  accessToken: text(),
  refreshToken: text(),
  idToken: text(),
  accessTokenExpiresAt: timestamp({ withTimezone: true }),
  refreshTokenExpiresAt: timestamp({ withTimezone: true }),
  scope: text(),
  password: text(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const authVerifications = pgTable("auth_verifications", {
  id: pk(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const authRateLimits = pgTable("auth_rate_limits", {
  id: pk(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint({ mode: "number" }).notNull(),
});

/** TOTP second factor. Secret is AES-GCM encrypted with the platform key; backup codes are SHA-256 hashed. */
export const userMfa = pgTable("user_mfa", {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  totpSecretEnc: text().notNull(),
  enabledAt: timestamp({ withTimezone: true }),
  lastUsedStep: bigint({ mode: "number" }),
  backupCodeHashes: text().array().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Wrapped data keys for platform-level (non-tenant) secrets such as login email and TOTP seeds. */
export const platformKeys = pgTable("platform_keys", {
  version: integer().primaryKey(),
  wrappedDek: text().notNull(),
  createdAt: createdAt(),
});

/** Token buckets for app-level rate limits. Keys never contain raw PII (identifiers are hashed). */
export const rateLimits = pgTable("rate_limits", {
  key: text().primaryKey(),
  tokens: integer().notNull(),
  resetAt: timestamp({ withTimezone: true }).notNull(),
});
