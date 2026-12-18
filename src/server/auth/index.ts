import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getSessionFromCtx } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { emailOTP, phoneNumber } from "better-auth/plugins";
import { eq } from "drizzle-orm";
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
import { sendEmail, sendSms } from "@/server/notify";
import { LIMITS, tryConsume } from "@/server/ratelimit";
import { isE164, normalizeEmail, normalizePhone } from "@/lib/phone";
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
    emailAndPassword: { enabled: false },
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
        // Per IP. Offices share an IP, so these are looser; each email/phone is also limited to
        // LIMITS.otpSend in the send hooks below, and each OTP allows only 5 attempts.
        "/email-otp/send-verification-otp": { window: 600, max: 40 },
        "/sign-in/email-otp": { window: 600, max: 60 },
        "/phone-number/send-otp": { window: 600, max: 40 },
        "/phone-number/verify": { window: 600, max: 60 },
      },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 5,
        storeOTP: "hashed",
        async sendVerificationOTP({ email, otp }) {
          // Silently drop when this address has had too many codes: no account enumeration, no mail bombing.
          if (
            !(await tryConsume(
              `otp:email:${blindIndex("platform", "email", normalizeEmail(email))}`,
              LIMITS.otpSend,
            ))
          )
            return;
          await sendEmail({
            to: email,
            subject: `${otp} is your HomedizaCRM sign-in code`,
            text: `Your sign-in code is ${otp}. It expires in 5 minutes.\n\nIf you did not ask for this, you can ignore this email.`,
          });
        },
      }),
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 5,
        phoneNumberValidator: (p) => isE164(p),
        // Only text numbers that belong to a user, or a signed-in user adding their own number.
        // Unknown numbers get the same response, so the endpoint does not reveal who has an account.
        async sendOTP({ phoneNumber: phone, code }, ctx) {
          const e164 = normalizePhone(phone);
          if (!e164) return;
          if (
            !(await tryConsume(
              `otp:phone:${blindIndex("platform", "phone", e164)}`,
              LIMITS.otpSend,
            ))
          )
            return;
          const known = await authDb()
            .select({ id: users.id })
            .from(users)
            .where(eq(users.phoneNumber, blindIndex("platform", "phone", e164)))
            .limit(1);
          const signedIn = !known[0] && ctx ? await getSessionFromCtx(ctx).catch(() => null) : null;
          if (!known[0] && !signedIn) return;
          await sendSms({
            to: e164,
            text: `${code} is your HomedizaCRM code. It expires in 5 minutes.`,
            templateVars: { otp: code },
          });
        },
      }),
      nextCookies(),
    ],
  });
}

type Auth = ReturnType<typeof createAuth>;
const g = globalThis as unknown as { __hdzAuth?: Auth };

export function auth(): Auth {
  return (g.__hdzAuth ??= createAuth());
}
