import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, or } from "drizzle-orm";
import { headers } from "next/headers";
import { cache } from "react";
import { auth } from "@/server/auth";
import * as store from "@/server/auth/store";
import { withTenant, withUser } from "@/server/db/client";
import {
  memberships,
  roleGrants,
  teamMembers,
  teams,
  tenantSettings,
  tenants,
  userGrants,
} from "@/server/db/schema";
import { mfaEnabled } from "@/server/auth/mfa-mode";
import { MfaRequiredError, NoTenantError, UnauthorizedError } from "@/server/ops/errors";
import { requiresMfa, resolvePermissions, type PolicySubject, type Role } from "@/server/policy";

export type RequestMeta = { ip: string | null; userAgent: string | null; requestId: string };

export type UserContext = RequestMeta & {
  kind: "user";
  sessionId: string;
  userId: string;
  userName: string;
  email: string;
  activeTenantId: string | null;
  mfaEnrolled: boolean;
  mfaVerified: boolean;
};

export type TenantContext = PolicySubject &
  RequestMeta & {
    kind: "tenant";
    tenantId: string;
    tenant: { name: string; slug: string; kind: "broker" | "mandate_broker" | "developer" };
    sessionId: string | null;
    userName: string;
    email: string;
    idleTimeoutMinutes: number;
  };

const DEFAULT_IDLE_MINUTES = 30;

export async function getRequestMeta(): Promise<RequestMeta> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    ip: fwd || h.get("x-real-ip") || null,
    userAgent: h.get("user-agent"),
    requestId: h.get("x-request-id") ?? randomUUID(),
  };
}

const getSession = cache(async () => {
  const h = await headers();
  return auth().api.getSession({ headers: h });
});

/** Signed-in user, without a tenant. Throws UnauthorizedError / MfaRequiredError. */
export const getUserContext = cache(
  async (opts: { allowPendingMfa?: boolean } = {}): Promise<UserContext> => {
    const s = await getSession();
    if (!s) throw new UnauthorizedError();
    const sess = s.session as typeof s.session & {
      activeTenantId?: string | null;
      mfaVerifiedAt?: Date | null;
      lastActiveAt?: Date | null;
    };
    const last = sess.lastActiveAt ? new Date(sess.lastActiveAt) : new Date(sess.createdAt);
    if (!sess.activeTenantId && Date.now() - last.getTime() > DEFAULT_IDLE_MINUTES * 60_000) {
      await store.deleteSession(sess.id);
      throw new UnauthorizedError("idle");
    }
    const mfa = await store.getMfa(s.user.id);
    const ctx: UserContext = {
      kind: "user",
      ...(await getRequestMeta()),
      sessionId: sess.id,
      userId: s.user.id,
      userName: s.user.name,
      email: s.user.email,
      activeTenantId: sess.activeTenantId ?? null,
      // With 2FA parked, an earlier enrolment is ignored so no one is asked for a code.
      mfaEnrolled: mfaEnabled() && !!mfa?.enabledAt,
      mfaVerified: !!sess.mfaVerifiedAt,
    };
    if (ctx.mfaEnrolled && !ctx.mfaVerified && !opts.allowPendingMfa)
      throw new MfaRequiredError(true);
    return ctx;
  },
);

/**
 * Load the tenant side of a context from the database: membership, effective permissions, teams.
 * Used by request resolution and by the isolation tests.
 */
export async function loadTenantContext(
  tenantId: string,
  user: { userId: string; userName: string; email: string; sessionId: string | null },
  meta: RequestMeta,
): Promise<TenantContext | null> {
  return withTenant({ tenantId, userId: user.userId }, async (tx) => {
    const m = (
      await tx
        .select({
          role: memberships.role,
          status: memberships.status,
          name: tenants.name,
          slug: tenants.slug,
          kind: tenants.kind,
        })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, user.userId)))
        .limit(1)
    )[0];
    if (!m || m.status !== "active") return null;
    const role = m.role as Role;
    // Sequential: one transaction is one connection.
    const rg = await tx
      .select({
        role: roleGrants.role,
        permission: roleGrants.permission,
        granted: roleGrants.granted,
      })
      .from(roleGrants)
      .where(eq(roleGrants.role, role));
    const ug = await tx
      .select({ permission: userGrants.permission })
      .from(userGrants)
      .where(eq(userGrants.userId, user.userId));
    const tm = await tx
      .selectDistinct({ id: teams.id })
      .from(teams)
      .leftJoin(teamMembers, eq(teamMembers.teamId, teams.id))
      .where(or(eq(teamMembers.userId, user.userId), eq(teams.managerUserId, user.userId)));
    const settings = await tx
      .select({ idle: tenantSettings.idleTimeoutMinutes })
      .from(tenantSettings)
      .limit(1);
    return {
      kind: "tenant",
      // Only the request fields: callers may pass a whole UserContext here.
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      tenantId,
      tenant: { name: m.name, slug: m.slug, kind: m.kind },
      sessionId: user.sessionId,
      userId: user.userId,
      userName: user.userName,
      email: user.email,
      role,
      permissions: resolvePermissions(
        role,
        rg as { role: Role; permission: string; granted: boolean }[],
        ug.map((g) => g.permission),
      ),
      teamIds: tm.map((t) => t.id),
      idleTimeoutMinutes: settings[0]?.idle ?? DEFAULT_IDLE_MINUTES,
    } satisfies TenantContext;
  });
}

export async function listMyTenants(userId: string) {
  return withUser(userId, (tx) =>
    tx
      .select({ id: tenants.id, name: tenants.name, slug: tenants.slug, role: memberships.role })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(and(eq(memberships.userId, userId), eq(memberships.status, "active")))
      .orderBy(tenants.name),
  );
}

/** The full context for a tenant-scoped request. Enforces idle timeout and required 2FA. */
export const getTenantContext = cache(async (): Promise<TenantContext> => {
  const user = await getUserContext({ allowPendingMfa: true });
  let tenantId = user.activeTenantId;
  let ctx = tenantId ? await loadTenantContext(tenantId, user, user) : null;
  if (!ctx) {
    const mine = await listMyTenants(user.userId);
    const first = mine[0];
    if (!first) throw new NoTenantError();
    tenantId = first.id;
    await store.setActiveTenant(user.sessionId, tenantId);
    ctx = await loadTenantContext(tenantId, user, user);
    if (!ctx) throw new NoTenantError();
  }
  const s = await getSession();
  const sess = s?.session as { lastActiveAt?: Date | null; createdAt: Date } | undefined;
  const last = sess?.lastActiveAt
    ? new Date(sess.lastActiveAt)
    : sess
      ? new Date(sess.createdAt)
      : new Date();
  if (Date.now() - last.getTime() > ctx.idleTimeoutMinutes * 60_000) {
    await store.deleteSession(user.sessionId);
    throw new UnauthorizedError("idle");
  }
  if (user.mfaEnrolled && !user.mfaVerified) throw new MfaRequiredError(true);
  if (mfaEnabled() && requiresMfa(ctx.role) && !user.mfaEnrolled) throw new MfaRequiredError(false);
  await store.touchSession(user.sessionId);
  return ctx;
});
