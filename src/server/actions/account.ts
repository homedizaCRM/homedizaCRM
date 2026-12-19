"use server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { record } from "@/server/audit";
import { listMyTenants, loadTenantContext } from "@/server/context";
import * as mfa from "@/server/auth/mfa";
import { mfaEnabled } from "@/server/auth/mfa-mode";
import * as store from "@/server/auth/store";
import { emailHash } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import { invites, memberships, teamMembers } from "@/server/db/schema";
import { auditForUser, createTenantWithOwner, encryptMemberEmail } from "@/server/domain/tenancy";
import { defineAction } from "@/server/ops/define";
import { ConflictError, NotFoundError, ValidationError } from "@/server/ops/errors";
import { LIMITS } from "@/server/ratelimit";
import { uuidv7 } from "@/lib/uuid";
import { parseInviteToken } from "@/server/domain/invites";
import { noAadhaar } from "@/lib/validation";

const name = z.string().trim().min(2).max(120).pipe(noAadhaar);

export const createFirm = defineAction({
  name: "account.createFirm",
  auth: "user",
  input: z.object({ name, city: z.string().trim().min(2).max(60).default("Ahmedabad") }),
  rateLimit: LIMITS.signup,
  probe: () => ({ name: "Probe Realty", city: "Ahmedabad" }),
  handler: async ({ ctx, input }) => {
    const { tenantId } = await createTenantWithOwner({
      name: input.name,
      city: input.city,
      owner: { userId: ctx.userId, email: ctx.email },
      meta: {
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        requestId: ctx.requestId,
        sessionId: ctx.sessionId,
      },
    });
    await store.setActiveTenant(ctx.sessionId, tenantId);
    return { tenantId };
  },
});

export const switchTenant = defineAction({
  name: "account.switchTenant",
  auth: "user",
  input: z.object({ tenantId: z.uuid() }),
  probe: (b) => ({ tenantId: b.tenantId }),
  handler: async ({ ctx, input }) => {
    // Membership is checked through RLS: a firm the user is not in is invisible.
    const mine = await listMyTenants(ctx.userId);
    if (!mine.some((t) => t.id === input.tenantId)) throw new NotFoundError();
    await store.setActiveTenant(ctx.sessionId, input.tenantId);
    return { tenantId: input.tenantId };
  },
});

export const updateProfile = defineAction({
  name: "account.updateProfile",
  auth: "user",
  input: z.object({ name }),
  probe: () => ({ name: "Probe Name" }),
  handler: async ({ ctx, input }) => {
    const before = ctx.userName;
    await store.setUserName(ctx.userId, input.name);
    await auditForUser(ctx.userId, ctx, {
      action: "user.update",
      entityType: "user",
      entityId: ctx.userId,
      before: { name: before },
      after: { name: input.name },
    });
    return { name: input.name };
  },
});

export const revokeSession = defineAction({
  name: "account.revokeSession",
  auth: "user",
  input: z.object({ sessionId: z.uuid() }),
  probe: (b) => ({ sessionId: b.ownerSessionId }),
  handler: async ({ ctx, input }) => {
    // Scoped to the caller's own sessions by user id.
    const ok = await store.deleteUserSession(ctx.userId, input.sessionId);
    if (!ok) throw new NotFoundError();
    await auditForUser(ctx.userId, ctx, {
      action: "session.revoke",
      entityType: "session",
      entityId: input.sessionId,
    });
    return { revoked: 1 };
  },
});

export const revokeOtherSessions = defineAction({
  name: "account.revokeOtherSessions",
  auth: "user",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ ctx }) => {
    const n = await store.deleteOtherSessions(ctx.userId, ctx.sessionId);
    await auditForUser(ctx.userId, ctx, {
      action: "session.revoke_others",
      entityType: "session",
      after: { count: n },
    });
    return { revoked: n };
  },
});

export const startMfaEnrolment = defineAction({
  name: "account.mfaStart",
  auth: "user",
  allowPendingMfa: true,
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ ctx }) => {
    if (!mfaEnabled()) throw new ConflictError("Two-step sign-in is switched off for now.");
    if (ctx.mfaEnrolled && !ctx.mfaVerified)
      throw new ConflictError("Verify your current authenticator first.");
    return mfa.startEnrolment(ctx.userId, ctx.email);
  },
});

export const confirmMfaEnrolment = defineAction({
  name: "account.mfaConfirm",
  auth: "user",
  allowPendingMfa: true,
  input: z.object({
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Enter the 6-digit code"),
  }),
  rateLimit: LIMITS.mfaVerify,
  probe: () => ({ code: "000000" }),
  handler: async ({ ctx, input }) => {
    if (ctx.mfaEnrolled && !ctx.mfaVerified)
      throw new ConflictError("Verify your current authenticator first.");
    const codes = await mfa.confirmEnrolment(ctx.userId, input.code);
    if (!codes)
      throw new ValidationError("That code did not match. Try the newest code.", {
        code: ["Code did not match"],
      });
    await store.markMfaVerified(ctx.sessionId);
    await auditForUser(ctx.userId, ctx, {
      action: "mfa.enable",
      entityType: "user",
      entityId: ctx.userId,
    });
    return { backupCodes: codes };
  },
});

export const verifyMfa = defineAction({
  name: "account.mfaVerify",
  auth: "user",
  allowPendingMfa: true,
  input: z.object({ code: z.string().trim().min(6).max(16) }),
  rateLimit: LIMITS.mfaVerify,
  probe: () => ({ code: "000000" }),
  handler: async ({ ctx, input }) => {
    const ok = await mfa.verifySecondFactor(ctx.userId, input.code);
    await auditForUser(ctx.userId, ctx, {
      action: ok ? "mfa.verify" : "mfa.verify_failed",
      entityType: "user",
      entityId: ctx.userId,
    });
    if (!ok)
      throw new ValidationError("That code did not match.", { code: ["Code did not match"] });
    await store.markMfaVerified(ctx.sessionId);
    return { verified: true };
  },
});

export const acceptInvite = defineAction({
  name: "account.acceptInvite",
  auth: "user",
  input: z.object({ token: z.string().min(10).max(200) }),
  rateLimit: LIMITS.inviteAccept,
  probe: (b) => ({ token: b.inviteToken }),
  handler: async ({ ctx, input }) => {
    const parsed = parseInviteToken(input.token);
    if (!parsed) throw new NotFoundError();
    const { tenantId, tokenHash } = parsed;
    // The token is the credential; RLS confines the lookup to the tenant it names.
    await withTenant({ tenantId, userId: ctx.userId }, async (tx) => {
      const inv = (
        await tx
          .select()
          .from(invites)
          .where(
            and(
              eq(invites.tokenHash, tokenHash),
              isNull(invites.acceptedAt),
              isNull(invites.revokedAt),
            ),
          )
          .limit(1)
      )[0];
      if (!inv || inv.expiresAt < new Date()) throw new NotFoundError();
      if (inv.emailHash !== emailHash(tenantId, ctx.email)) {
        throw new ValidationError(
          "This invite was sent to a different email address. Sign in with that email.",
        );
      }
      const existing = (
        await tx
          .select()
          .from(memberships)
          .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, ctx.userId)))
          .limit(1)
      )[0];
      const actor = {
        tenantId,
        userId: ctx.userId,
        kind: "user" as const,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        requestId: ctx.requestId,
        deviceId: ctx.sessionId,
      };
      let membershipId = existing?.id;
      if (existing) {
        await tx
          .update(memberships)
          .set({ role: inv.role, status: "active" })
          .where(eq(memberships.id, existing.id));
      } else {
        membershipId = uuidv7();
        await tx.insert(memberships).values({
          id: membershipId,
          tenantId,
          userId: ctx.userId,
          role: inv.role,
          invitedBy: inv.invitedBy,
          emailEnc: await encryptMemberEmail(tx, tenantId, ctx.email),
        });
      }
      if (inv.teamId)
        await tx
          .insert(teamMembers)
          .values({ tenantId, teamId: inv.teamId, userId: ctx.userId })
          .onConflictDoNothing();
      await tx
        .update(invites)
        .set({ acceptedAt: new Date(), acceptedBy: ctx.userId })
        .where(eq(invites.id, inv.id));
      await record(tx, actor, {
        action: "invite.accept",
        entityType: "invite",
        entityId: inv.id,
        after: { role: inv.role },
      });
      await record(tx, actor, {
        action: "member.add",
        entityType: "membership",
        entityId: membershipId,
        after: { role: inv.role, userId: ctx.userId },
      });
    });
    await store.setActiveTenant(ctx.sessionId, tenantId);
    const loaded = await loadTenantContext(tenantId, ctx, ctx);
    return { tenantId, role: loaded?.role ?? null };
  },
});
