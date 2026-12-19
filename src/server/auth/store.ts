import "server-only";
import { and, eq, lt, ne } from "drizzle-orm";
import { authDb } from "@/server/db/client";
import { authSessions, platformAdmins, userMfa, users } from "@/server/db/schema";

/** Narrow helpers over the identity tables (auth role). No business data lives here. */

export async function touchSession(sessionId: string) {
  await authDb()
    .update(authSessions)
    .set({ lastActiveAt: new Date() })
    .where(
      and(
        eq(authSessions.id, sessionId),
        lt(authSessions.lastActiveAt, new Date(Date.now() - 60_000)),
      ),
    );
}

export async function setActiveTenant(sessionId: string, tenantId: string) {
  await authDb()
    .update(authSessions)
    .set({ activeTenantId: tenantId })
    .where(eq(authSessions.id, sessionId));
}

export async function markMfaVerified(sessionId: string) {
  await authDb()
    .update(authSessions)
    .set({ mfaVerifiedAt: new Date() })
    .where(eq(authSessions.id, sessionId));
}

export async function deleteSession(sessionId: string) {
  await authDb().delete(authSessions).where(eq(authSessions.id, sessionId));
}

export async function listUserSessions(userId: string) {
  return authDb()
    .select({
      id: authSessions.id,
      ipAddress: authSessions.ipAddress,
      userAgent: authSessions.userAgent,
      createdAt: authSessions.createdAt,
      lastActiveAt: authSessions.lastActiveAt,
      expiresAt: authSessions.expiresAt,
    })
    .from(authSessions)
    .where(eq(authSessions.userId, userId))
    .orderBy(authSessions.createdAt);
}

export async function deleteUserSession(userId: string, sessionId: string) {
  const res = await authDb()
    .delete(authSessions)
    .where(and(eq(authSessions.userId, userId), eq(authSessions.id, sessionId)))
    .returning({ id: authSessions.id });
  return res.length > 0;
}

export async function deleteOtherSessions(userId: string, keepSessionId: string) {
  const res = await authDb()
    .delete(authSessions)
    .where(and(eq(authSessions.userId, userId), ne(authSessions.id, keepSessionId)))
    .returning({ id: authSessions.id });
  return res.length;
}

export async function getMfa(userId: string) {
  const rows = await authDb().select().from(userMfa).where(eq(userMfa.userId, userId)).limit(1);
  return rows[0] ?? null;
}

export async function getUserName(userId: string) {
  const rows = await authDb()
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0]?.name ?? "";
}

export async function setUserName(userId: string, name: string) {
  await authDb().update(users).set({ name }).where(eq(users.id, userId));
}

/** True for people who run HomedizaCRM itself (`pnpm platform:admin`). Identity role only. */
export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const [row] = await authDb()
    .select({ userId: platformAdmins.userId })
    .from(platformAdmins)
    .where(eq(platformAdmins.userId, userId))
    .limit(1);
  return Boolean(row);
}
