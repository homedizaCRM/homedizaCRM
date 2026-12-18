import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { parseInviteToken } from "@/server/domain/invites";
import { listMyTenants } from "@/server/context";
import * as store from "@/server/auth/store";
import { withTenant } from "@/server/db/client";
import { invites, tenants } from "@/server/db/schema";
import { defineQuery } from "@/server/ops/define";
import { LIMITS } from "@/server/ratelimit";

export const getMySessions = defineQuery({
  name: "account.sessions",
  auth: "user",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ ctx }) => {
    const rows = await store.listUserSessions(ctx.userId);
    return rows.map((r) => ({ ...r, current: r.id === ctx.sessionId }));
  },
});

export const getMyAccount = defineQuery({
  name: "account.me",
  auth: "user",
  allowPendingMfa: true,
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ ctx }) => ({
    userId: ctx.userId,
    name: ctx.userName,
    email: ctx.email,
    mfaEnrolled: ctx.mfaEnrolled,
    mfaVerified: ctx.mfaVerified,
    tenants: await listMyTenants(ctx.userId),
  }),
});

/** Public: what an invite link is for. The token is the credential; nothing else is revealed. */
export const getInvitePreview = defineQuery({
  name: "account.invitePreview",
  auth: "public",
  rateLimit: LIMITS.inviteAccept,
  input: z.object({ token: z.string().min(10).max(200) }),
  probe: (b) => ({ token: `${b.tenantId}.${"x".repeat(43)}` }),
  handler: async ({ input }) => {
    const parsed = parseInviteToken(input.token);
    if (!parsed) return null;
    return withTenant({ tenantId: parsed.tenantId }, async (tx) => {
      const r = (
        await tx
          .select({ role: invites.role, expiresAt: invites.expiresAt, firm: tenants.name })
          .from(invites)
          .innerJoin(tenants, eq(tenants.id, invites.tenantId))
          .where(
            and(
              eq(invites.tokenHash, parsed.tokenHash),
              isNull(invites.acceptedAt),
              isNull(invites.revokedAt),
            ),
          )
          .limit(1)
      )[0];
      if (!r || r.expiresAt < new Date()) return null;
      return { firm: r.firm, role: r.role };
    });
  },
});
