import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateSecret, generateURI, verify } from "otplib";
import { authDb } from "@/server/db/client";
import { userMfa } from "@/server/db/schema";
import { decryptPlatform, encryptPlatform } from "@/server/crypto";

const SECRET_FIELD = { table: "user_mfa", column: "totp_secret" };
const PERIOD = 30;

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/** Start (or restart) enrolment. Returns the otpauth URI for the QR code. */
export async function startEnrolment(userId: string, label: string) {
  const secret = generateSecret();
  const enc = await encryptPlatform(SECRET_FIELD, secret);
  await authDb()
    .insert(userMfa)
    .values({ userId, totpSecretEnc: enc })
    .onConflictDoUpdate({
      target: userMfa.userId,
      set: { totpSecretEnc: enc, enabledAt: null, lastUsedStep: null, backupCodeHashes: [] },
    });
  return { uri: generateURI({ issuer: "HomedizaCRM", label, secret }), secret };
}

async function checkTotp(userId: string, code: string): Promise<boolean> {
  const row = (await authDb().select().from(userMfa).where(eq(userMfa.userId, userId)).limit(1))[0];
  if (!row) return false;
  const secret = await decryptPlatform(SECRET_FIELD, row.totpSecretEnc);
  const res = await verify({
    secret,
    token: code,
    period: PERIOD,
    epochTolerance: [PERIOD, PERIOD],
    ...(row.lastUsedStep != null ? { afterTimeStep: row.lastUsedStep } : {}),
  });
  if (!res.valid) return false;
  // Replay protection: remember the step that was used.
  const step =
    "timeStep" in res && typeof res.timeStep === "number"
      ? res.timeStep
      : Math.floor(Date.now() / 1000 / PERIOD);
  await authDb().update(userMfa).set({ lastUsedStep: step }).where(eq(userMfa.userId, userId));
  return true;
}

/** Confirm enrolment with a first code. Returns one-time backup codes to show once. */
export async function confirmEnrolment(userId: string, code: string): Promise<string[] | null> {
  if (!(await checkTotp(userId, code))) return null;
  const codes = Array.from({ length: 8 }, () => randomBytes(5).toString("hex").toUpperCase());
  await authDb()
    .update(userMfa)
    .set({ enabledAt: new Date(), backupCodeHashes: codes.map(sha256) })
    .where(eq(userMfa.userId, userId));
  return codes;
}

/** Verify a TOTP code or a backup code (backup codes are single use). */
export async function verifySecondFactor(userId: string, input: string): Promise<boolean> {
  const code = input.replace(/\s|-/g, "").toUpperCase();
  if (/^\d{6}$/.test(code)) return checkTotp(userId, code);
  const row = (await authDb().select().from(userMfa).where(eq(userMfa.userId, userId)).limit(1))[0];
  if (!row?.enabledAt) return false;
  const h = Buffer.from(sha256(code));
  const idx = row.backupCodeHashes.findIndex(
    (x) => x.length === h.length && timingSafeEqual(Buffer.from(x), h),
  );
  if (idx < 0) return false;
  const remaining = row.backupCodeHashes.filter((_, i) => i !== idx);
  await authDb()
    .update(userMfa)
    .set({ backupCodeHashes: remaining })
    .where(eq(userMfa.userId, userId));
  return true;
}

export async function disableMfa(userId: string) {
  await authDb().delete(userMfa).where(eq(userMfa.userId, userId));
}
