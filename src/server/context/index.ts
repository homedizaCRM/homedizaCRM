import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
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
  subscriptions,
  tenantSettings,
  tenants,
  userGrants,
} from "@/server/db/schema";
import { mfaEnabled } from "@/server/auth/mfa-mode";
import { ensureSubscription } from "@/server/billing/store";
import { billingState, type BillingState, type SubscriptionStatus } from "@/lib/billing";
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
    /** The firm's HomedizaCRM plan right now (trial, paid, grace, read-only). */
    billing: BillingState;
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
    // With 2FA parked there is nothing to look up, so skip the round trip.
    const mfa = mfaEnabled() ? await store.getMfa(s.user.id) : null;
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
    // One round trip: membership, role grants, user grants, teams and idle timeout together.
    // Every subquery still runs under this tenant's RLS.
    const m = (
      await tx
        .select({
          role: memberships.role,
          status: memberships.status,
          name: tenants.name,
          slug: tenants.slug,
          kind: tenants.kind,
          roleGrants: sql<{ role: Role; permission: string; granted: boolean }[]>`(
            select coalesce(json_agg(json_build_object(
              'role', ${roleGrants.role}, 'permission', ${roleGrants.permission}, 'granted', ${roleGrants.granted}
            )), '[]'::json)
            from ${roleGrants} where ${roleGrants.role} = ${memberships.role})`,
          userGrants: sql<string[]>`(
            select coalesce(json_agg(${userGrants.permission}), '[]'::json)
            from ${userGrants} where ${userGrants.userId} = ${user.userId})`,
          teamIds: sql<string[]>`(
            select coalesce(json_agg(distinct ${teams.id}), '[]'::json)
            from ${teams} left join ${teamMembers} on ${teamMembers.teamId} = ${teams.id}
            where ${teamMembers.userId} = ${user.userId} or ${teams.managerUserId} = ${user.userId})`,
          idle: sql<
            number | null
          >`(select ${tenantSettings.idleTimeoutMinutes} from ${tenantSettings} limit 1)`,
          plan: sql<{
            status: SubscriptionStatus;
            trialEndsAt: string;
            periodEnd: string | null;
          } | null>`(
            select json_build_object('status', ${subscriptions.status}, 'trialEndsAt', ${subscriptions.trialEndsAt},
              'periodEnd', ${subscriptions.currentPeriodEnd})
            from ${subscriptions} limit 1)`,
        })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, user.userId)))
        .limit(1)
    )[0];
    if (!m || m.status !== "active") return null;
    const role = m.role as Role;
    // Firms made before billing existed start their 14-day trial on first use (one write, once).
    const plan = m.plan
      ? {
          status: m.plan.status,
          trialEndsAt: new Date(m.plan.trialEndsAt),
          currentPeriodEnd: m.plan.periodEnd ? new Date(m.plan.periodEnd) : null,
        }
      : await ensureSubscription(tx, tenantId);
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
      permissions: resolvePermissions(role, m.roleGrants, m.userGrants),
      teamIds: m.teamIds,
      idleTimeoutMinutes: m.idle ?? DEFAULT_IDLE_MINUTES,
      billing: billingState(plan),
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
  // The store only writes once a minute anyway; skip the round trip when we already know it's fresh.
  if (Date.now() - last.getTime() > 60_000) await store.touchSession(user.sessionId);
  return ctx;
});

export type PlatformContext = UserContext & { platformAdmin: boolean };

/** The signed-in user plus whether they run the platform (identity role reads `platform_admins`). */
export async function platformContext(ctx: UserContext): Promise<PlatformContext> {
  return { ...ctx, platformAdmin: await store.isPlatformAdmin(ctx.userId) };
}
