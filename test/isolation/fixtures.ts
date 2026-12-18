import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { auth } from "@/server/auth";
import { loadTenantContext, type TenantContext, type UserContext } from "@/server/context";
import { emailHash, encryptField } from "@/server/crypto";
import { authDb, withTenant } from "@/server/db/client";
import {
  authSessions,
  developers,
  invites,
  memberships,
  projects,
  roleGrants,
  teamMembers,
  teams,
  userGrants,
} from "@/server/db/schema";
import { createTenantWithOwner, encryptMemberEmail } from "@/server/domain/tenancy";
import type { IsolationFixture } from "@/server/ops/registry";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin, lastOtpFor } from "../helpers";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "isolation" };

export async function signUp(email: string, name: string) {
  await auth().api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const res = await auth().api.signInEmailOTP({ body: { email, otp: await lastOtpFor(email) } });
  await asAdmin((c) => c.query("UPDATE users SET name = $1 WHERE id = $2", [name, res.user.id]));
  const s = (
    await authDb()
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(eq(authSessions.token, res.token))
      .limit(1)
  )[0]!;
  return { userId: res.user.id, sessionId: s.id, email: res.user.email };
}

export type TenantWorld = IsolationFixture & {
  marker: string;
  ownerEmail: string;
  ownerCtx: TenantContext;
  ownerUserCtx: UserContext;
};

/** A complete tenant with a row in every tenant table. `marker` appears in all its names. */
export async function buildTenant(marker: string): Promise<TenantWorld> {
  const stamp = `${Date.now()}${randomBytes(2).toString("hex")}`;
  const owner = await signUp(
    `${marker.toLowerCase()}.owner.${stamp}@example.com`,
    `${marker} Owner`,
  );
  const agent = await signUp(
    `${marker.toLowerCase()}.agent.${stamp}@example.com`,
    `${marker} Agent`,
  );
  const { tenantId } = await createTenantWithOwner({
    name: `${marker} Homes`,
    city: "Ahmedabad",
    owner,
    meta: { ...meta, sessionId: owner.sessionId },
  });

  const inviteSecret = randomBytes(32).toString("base64url");
  const ids = await withTenant({ tenantId, userId: owner.userId }, async (tx) => {
    const membershipId = uuidv7();
    await tx.insert(memberships).values({
      id: membershipId,
      tenantId,
      userId: agent.userId,
      role: "sales_agent",
      emailEnc: await encryptMemberEmail(tx, tenantId, agent.email),
    });
    const teamId = uuidv7();
    await tx
      .insert(teams)
      .values({ id: teamId, tenantId, name: `${marker} Team`, managerUserId: owner.userId });
    await tx.insert(teamMembers).values({ tenantId, teamId, userId: agent.userId });
    const inviteId = uuidv7();
    const invitee = `${marker.toLowerCase()}.invitee.${stamp}@example.com`;
    await tx.insert(invites).values({
      id: inviteId,
      tenantId,
      emailEnc: await encryptField(tx, tenantId, { table: "invites", column: "email" }, invitee),
      emailHash: emailHash(tenantId, invitee),
      role: "telecaller",
      tokenHash: createHash("sha256").update(inviteSecret).digest("hex"),
      invitedBy: owner.userId,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const developerId = uuidv7();
    await tx.insert(developers).values({ id: developerId, tenantId, name: `${marker} Developers` });
    const projectId = uuidv7();
    await tx.insert(projects).values({
      id: projectId,
      tenantId,
      developerId,
      name: `${marker} Heights`,
      locality: `${marker}nagar`,
      bhkOptions: [2, 3],
    });
    // role_grants / user_grants rows so those tables are covered too
    await tx
      .insert(roleGrants)
      .values({ tenantId, role: "telecaller", permission: "report.read", granted: true });
    await tx
      .insert(userGrants)
      .values({ tenantId, userId: agent.userId, permission: "lead.read.all" });
    return { membershipId, teamId, inviteId, developerId, projectId };
  });

  const [noticeId, auditEventId] = await asAdmin(async (c) => [
    (await c.query("SELECT id FROM privacy_notices WHERE tenant_id = $1 LIMIT 1", [tenantId]))
      .rows[0].id as string,
    (await c.query("SELECT id FROM audit_events WHERE tenant_id = $1 LIMIT 1", [tenantId])).rows[0]
      .id as string,
  ]);

  const ownerCtx = (await loadTenantContext(
    tenantId,
    {
      userId: owner.userId,
      userName: `${marker} Owner`,
      email: owner.email,
      sessionId: owner.sessionId,
    },
    meta,
  ))!;
  const ownerUserCtx: UserContext = {
    kind: "user",
    ...meta,
    sessionId: owner.sessionId,
    userId: owner.userId,
    userName: `${marker} Owner`,
    email: owner.email,
    activeTenantId: tenantId,
    mfaEnrolled: true,
    mfaVerified: true,
  };
  return {
    marker,
    tenantId,
    ownerUserId: owner.userId,
    ownerSessionId: owner.sessionId,
    ownerEmail: owner.email,
    agentUserId: agent.userId,
    inviteToken: `${tenantId}.${inviteSecret}`,
    noticeId,
    auditEventId,
    ...ids,
    ownerCtx,
    ownerUserCtx,
  };
}
