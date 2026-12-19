"use server";
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { diff, record } from "@/server/audit";
import { emailHash, encryptField } from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import { invites, memberships, teams } from "@/server/db/schema";
import { env } from "@/server/env";
import { sendEmail } from "@/server/notify";
import { defineAction } from "@/server/ops/define";
import { ConflictError, ForbiddenError, NotFoundError } from "@/server/ops/errors";
import { canAssignRole, canManageMember, isOwnerRole, ROLES } from "@/server/policy";
import { LIMITS } from "@/server/ratelimit";
import { maskEmail, normalizeEmail } from "@/lib/phone";
import { uuidv7 } from "@/lib/uuid";

const role = z.enum(ROLES);
const INVITE_TTL_DAYS = 7;

export const inviteMember = defineAction({
  name: "members.invite",
  auth: "tenant",
  permission: "user.invite",
  rateLimit: LIMITS.invite,
  input: z.object({ email: z.email().transform(normalizeEmail), role, teamId: z.uuid().nullish() }),
  probe: (b) => ({ email: "probe@example.com", role: "sales_agent", teamId: b.teamId }),
  handler: async ({ tx, ctx, input, actor }) => {
    if (!canAssignRole(ctx, input.role)) throw new ForbiddenError("role");
    if (input.teamId) {
      const team = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.id, input.teamId))
        .limit(1);
      if (!team[0]) throw new NotFoundError();
    }
    const hash = emailHash(ctx.tenantId, input.email);
    const pending = await tx
      .select({ id: invites.id })
      .from(invites)
      .where(
        and(eq(invites.emailHash, hash), isNull(invites.acceptedAt), isNull(invites.revokedAt)),
      )
      .limit(1);
    if (pending[0]) throw new ConflictError("There is already a pending invite for this email.");

    const secret = randomBytes(32).toString("base64url");
    const id = uuidv7();
    await tx.insert(invites).values({
      id,
      tenantId: ctx.tenantId,
      emailEnc: await encryptField(
        tx,
        ctx.tenantId,
        { table: "invites", column: "email" },
        input.email,
      ),
      emailHash: hash,
      role: input.role,
      teamId: input.teamId ?? null,
      tokenHash: createHash("sha256").update(secret).digest("hex"),
      invitedBy: ctx.userId,
      expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
    });
    await record(tx, actor, {
      action: "member.invite",
      entityType: "invite",
      entityId: id,
      after: { email: maskEmail(input.email), role: input.role, teamId: input.teamId ?? null },
    });
    const link = `${env().APP_URL}/invite/${ctx.tenantId}.${secret}`;
    await sendEmail({
      to: input.email,
      subject: `${ctx.userName || "Your team"} invited you to ${ctx.tenant.name} on HomedizaCRM`,
      text: `You have been invited to join ${ctx.tenant.name} on HomedizaCRM.\n\nAccept the invite: ${link}\n\nThis link expires in ${INVITE_TTL_DAYS} days.`,
    });
    return { id };
  },
});

export const revokeInvite = defineAction({
  name: "members.revokeInvite",
  auth: "tenant",
  permission: "user.invite",
  input: z.object({ inviteId: z.uuid() }),
  probe: (b) => ({ inviteId: b.inviteId }),
  handler: async ({ tx, input, actor }) => {
    const res = await tx
      .update(invites)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(invites.id, input.inviteId), isNull(invites.acceptedAt), isNull(invites.revokedAt)),
      )
      .returning({ id: invites.id });
    if (!res[0]) throw new NotFoundError();
    await record(tx, actor, {
      action: "member.invite_revoke",
      entityType: "invite",
      entityId: input.inviteId,
    });
    return { id: input.inviteId };
  },
});

export const changeMemberRole = defineAction({
  name: "members.changeRole",
  auth: "tenant",
  permission: "user.manage",
  input: z.object({ membershipId: z.uuid(), role }),
  probe: (b) => ({ membershipId: b.membershipId, role: "sales_agent" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const m = (
      await tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.id, input.membershipId), eq(memberships.tenantId, ctx.tenantId)))
        .limit(1)
    )[0];
    if (!m) throw new NotFoundError();
    if (m.userId === ctx.userId) throw new ConflictError("You cannot change your own role.");
    if (!canManageMember(ctx, m.role) || !canAssignRole(ctx, input.role))
      throw new ForbiddenError("role");
    if (isOwnerRole(m.role) && !isOwnerRole(input.role)) await assertAnotherOwner(tx, ctx.tenantId);
    await tx.update(memberships).set({ role: input.role }).where(eq(memberships.id, m.id));
    await record(tx, actor, {
      action: "member.role_change",
      entityType: "membership",
      entityId: m.id,
      ...diff({ role: m.role }, { role: input.role }),
    });
    return { id: m.id, role: input.role };
  },
});

export const setMemberStatus = defineAction({
  name: "members.setStatus",
  // Lets an owner switch staff off (fewer seats) before paying.
  allowWhenReadOnly: true,
  auth: "tenant",
  permission: "user.manage",
  input: z.object({ membershipId: z.uuid(), status: z.enum(["active", "disabled"]) }),
  probe: (b) => ({ membershipId: b.membershipId, status: "disabled" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const m = (
      await tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.id, input.membershipId), eq(memberships.tenantId, ctx.tenantId)))
        .limit(1)
    )[0];
    if (!m) throw new NotFoundError();
    if (m.userId === ctx.userId) throw new ConflictError("You cannot disable yourself.");
    if (!canManageMember(ctx, m.role)) throw new ForbiddenError("role");
    if (isOwnerRole(m.role) && input.status === "disabled")
      await assertAnotherOwner(tx, ctx.tenantId);
    await tx.update(memberships).set({ status: input.status }).where(eq(memberships.id, m.id));
    await record(tx, actor, {
      action: input.status === "disabled" ? "member.disable" : "member.enable",
      entityType: "membership",
      entityId: m.id,
      ...diff({ status: m.status }, { status: input.status }),
    });
    return { id: m.id, status: input.status };
  },
});

async function assertAnotherOwner(tx: Tx, tenantId: string) {
  const r = await tx
    .select({ n: count() })
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.role, "owner"),
        eq(memberships.status, "active"),
      ),
    );
  // The member being changed is one of the counted owners.
  if ((r[0]?.n ?? 0) <= 1) throw new ConflictError("A firm needs at least one active owner.");
}
