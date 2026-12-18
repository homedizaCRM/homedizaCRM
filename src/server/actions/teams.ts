"use server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { diff, record } from "@/server/audit";
import { memberships, teamMembers, teams } from "@/server/db/schema";
import { defineAction } from "@/server/ops/define";
import { ConflictError, NotFoundError, ValidationError } from "@/server/ops/errors";
import type { Tx } from "@/server/db/client";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";

const teamName = z.string().trim().min(2).max(60).pipe(noAadhaar);

/** All given user ids must be active members of this tenant (RLS limits the lookup to it). */
async function assertMembers(tx: Tx, tenantId: string, userIds: string[]) {
  if (!userIds.length) return;
  const found = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        inArray(memberships.userId, userIds),
        eq(memberships.status, "active"),
      ),
    );
  if (found.length !== new Set(userIds).size)
    throw new ValidationError("Some people are not members of this firm.");
}

export const createTeam = defineAction({
  name: "teams.create",
  auth: "tenant",
  permission: "team.manage",
  input: z.object({ name: teamName, managerUserId: z.uuid().nullish() }),
  probe: (b) => ({ name: "Probe team", managerUserId: b.ownerUserId }),
  handler: async ({ tx, ctx, input, actor }) => {
    if (input.managerUserId) await assertMembers(tx, ctx.tenantId, [input.managerUserId]);
    const id = uuidv7();
    try {
      await tx.insert(teams).values({
        id,
        tenantId: ctx.tenantId,
        name: input.name,
        managerUserId: input.managerUserId ?? null,
      });
    } catch {
      throw new ConflictError("A team with this name already exists.");
    }
    await record(tx, actor, {
      action: "team.create",
      entityType: "team",
      entityId: id,
      after: { name: input.name, managerUserId: input.managerUserId ?? null },
    });
    return { id };
  },
});

export const updateTeam = defineAction({
  name: "teams.update",
  auth: "tenant",
  permission: "team.manage",
  input: z.object({ teamId: z.uuid(), name: teamName, managerUserId: z.uuid().nullish() }),
  probe: (b) => ({ teamId: b.teamId, name: "Hijacked", managerUserId: null }),
  handler: async ({ tx, ctx, input, actor }) => {
    const t = (await tx.select().from(teams).where(eq(teams.id, input.teamId)).limit(1))[0];
    if (!t) throw new NotFoundError();
    if (input.managerUserId) await assertMembers(tx, ctx.tenantId, [input.managerUserId]);
    await tx
      .update(teams)
      .set({ name: input.name, managerUserId: input.managerUserId ?? null })
      .where(eq(teams.id, t.id));
    await record(tx, actor, {
      action: "team.update",
      entityType: "team",
      entityId: t.id,
      ...diff(
        { name: t.name, managerUserId: t.managerUserId },
        { name: input.name, managerUserId: input.managerUserId ?? null },
      ),
    });
    return { id: t.id };
  },
});

export const deleteTeam = defineAction({
  name: "teams.delete",
  auth: "tenant",
  permission: "team.manage",
  input: z.object({ teamId: z.uuid() }),
  probe: (b) => ({ teamId: b.teamId }),
  handler: async ({ tx, input, actor }) => {
    const res = await tx
      .delete(teams)
      .where(eq(teams.id, input.teamId))
      .returning({ id: teams.id, name: teams.name });
    if (!res[0]) throw new NotFoundError();
    await record(tx, actor, {
      action: "team.delete",
      entityType: "team",
      entityId: input.teamId,
      before: { name: res[0].name },
    });
    return { id: input.teamId };
  },
});

export const setTeamMembers = defineAction({
  name: "teams.setMembers",
  auth: "tenant",
  permission: "team.manage",
  input: z.object({ teamId: z.uuid(), userIds: z.array(z.uuid()).max(500) }),
  probe: (b) => ({ teamId: b.teamId, userIds: [b.agentUserId] }),
  handler: async ({ tx, ctx, input, actor }) => {
    const t = (
      await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, input.teamId)).limit(1)
    )[0];
    if (!t) throw new NotFoundError();
    const userIds = [...new Set(input.userIds)];
    await assertMembers(tx, ctx.tenantId, userIds);
    const before = (
      await tx
        .select({ userId: teamMembers.userId })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, t.id))
    ).map((r) => r.userId);
    await tx.delete(teamMembers).where(eq(teamMembers.teamId, t.id));
    if (userIds.length)
      await tx
        .insert(teamMembers)
        .values(userIds.map((userId) => ({ tenantId: ctx.tenantId, teamId: t.id, userId })));
    await record(tx, actor, {
      action: "team.members_set",
      entityType: "team",
      entityId: t.id,
      before: { userIds: before.sort() },
      after: { userIds: userIds.sort() },
    });
    return { id: t.id, count: userIds.length };
  },
});
