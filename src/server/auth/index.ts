import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { authDb } from "@/server/db/client";
import {
  authAccounts,
  authRateLimits,
  authSessions,
  authVerifications,
  users,
} from "@/server/db/schema";
import { blindIndex } from "@/server/crypto";
import { env } from "@/server/env";
import { sendEmail } from "@/server/notify";
import { LIMITS, tryConsume } from "@/server/ratelimit";
import { normalizeEmail } from "@/lib/phone";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/password";
import { uuidv7 } from "@/lib/uuid";
import { piiAdapter } from "./pii-adapter";

function createAuth() {
  const e = env();
  const secure = e.APP_URL.startsWith("https://");
  return betterAuth({
    appName: "HomedizaCRM",
    baseURL: e.APP_URL,
    secret: e.BETTER_AUTH_SECRET,
    trustedOrigins: [e.APP_URL],
    database: piiAdapter(
      drizzleAdapter(authDb(), {
        provider: "pg",
        schema: {
          user: users,
          session: authSessions,
          account: authAccounts,
          verification: authVerifications,
          rateLimit: authRateLimits,
        },
      }),
    ),
    // Email + password sign-in (no SMS or email codes, to keep running costs down).
    // Passwords are hashed with scrypt by Better Auth; Owner/Admin still need TOTP 2FA.
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      autoSignIn: true,
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 30,
      async onPasswordReset({ user }, request) {
        const { auditForUser } = await import("@/server/domain/tenancy");
        const h = request?.headers;
        await auditForUser(
          user.id,
          {
            ip: h?.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
            userAgent: h?.get("user-agent") ?? null,
            sessionId: null,
          },
          { action: "auth.password_reset", entityType: "user", entityId: user.id },
        );
      },
      async sendResetPassword({ user, url }) {
        // Silently drop when this address has had too many links: no mail bombing.
        if (
          !(await tryConsume(
            `pwreset:${blindIndex("platform", "email", normalizeEmail(user.email))}`,
            LIMITS.passwordReset,
          ))
        )
          return;
        await sendEmail({
          to: user.email,
          subject: "Reset your HomedizaCRM password",
          text: `Open this link to choose a new password. It works once and expires in 30 minutes.\n\n${url}\n\nIf you did not ask for this, you can ignore this email; your password stays the same.`,
        });
      },
    },
    hooks: {
      // Per-account brute-force guard on top of the per-IP limits below.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const body: unknown = ctx.body;
        const email =
          body && typeof body === "object" && "email" in body && typeof body.email === "string"
            ? body.email
            : "";
        if (!email) return;
        const key = `signin:${blindIndex("platform", "email", normalizeEmail(email))}`;
        if (!(await tryConsume(key, LIMITS.passwordSignIn)))
          throw new APIError("TOO_MANY_REQUESTS", { message: "Too many attempts" });
      }),
    },
    databaseHooks: {
      session: {
        // Sign-in and sign-out go to the audit log of every firm the user belongs to.
        // Lazy import: the domain layer depends on this module.
        create: {
          after: async (session) => {
            const { auditForUser } = await import("@/server/domain/tenancy");
            await auditForUser(
              session.userId,
              {
                ip: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
                sessionId: session.id,
              },
              { action: "auth.sign_in", entityType: "session", entityId: session.id },
            );
          },
        },
        delete: {
          after: async (session) => {
            const { auditForUser } = await import("@/server/domain/tenancy");
            await auditForUser(
              session.userId,
              {
                ip: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
                sessionId: session.id,
              },
              { action: "auth.sign_out", entityType: "session", entityId: session.id },
            );
          },
        },
      },
    },
    user: {
      additionalFields: {
        emailEnc: { type: "string", required: false, input: false, returned: false },
        phoneNumberEnc: { type: "string", required: false, input: false, returned: false },
      },
    },
    session: {
      expiresIn: 60 * 60 * 12, // absolute lifetime 12h; idle timeout is enforced per tenant
      updateAge: 60 * 60,
      cookieCache: { enabled: false }, // revocation must take effect immediately
      additionalFields: {
        activeTenantId: { type: "string", required: false, input: false },
        mfaVerifiedAt: { type: "date", required: false, input: false },
        lastActiveAt: { type: "date", required: false, input: false },
      },
    },
    advanced: {
      useSecureCookies: secure,
      cookiePrefix: "hdz",
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure, path: "/" },
      database: { generateId: () => uuidv7() },
      ipAddress: { ipAddressHeaders: ["x-forwarded-for", "x-real-ip"] },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        // Per IP. Offices share an IP, so these are looser; each email is also limited to
        // LIMITS.passwordSignIn / LIMITS.passwordReset in the hooks above.
        "/sign-in/email": { window: 600, max: 60 },
        "/sign-up/email": { window: 3600, max: 20 },
        "/request-password-reset": { window: 3600, max: 20 },
        "/reset-password": { window: 600, max: 20 },
      },
    },
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;
const g = globalThis as unknown as { __hdzAuth?: Auth };

export function auth(): Auth {
  return (g.__hdzAuth ??= createAuth());
}
