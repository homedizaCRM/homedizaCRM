"use server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { record } from "@/server/audit";
import { memberships, roleGrants, userGrants } from "@/server/db/schema";
import { defineAction } from "@/server/ops/define";
import { ConflictError, NotFoundError } from "@/server/ops/errors";
import { isRoleEditable, PERMISSIONS, ROLES } from "@/server/policy";

const editableRole = z
  .enum(ROLES)
  .refine(isRoleEditable, "The owner role always has every permission.");

export const setRolePermission = defineAction({
  name: "roles.setPermission",
  auth: "tenant",
  permission: "role.manage",
  input: z.object({ role: editableRole, permission: z.enum(PERMISSIONS), granted: z.boolean() }),
  probe: () => ({ role: "sales_agent", permission: "lead.read.all", granted: true }),
  handler: async ({ tx, ctx, input, actor }) => {
    if (input.permission === "app.access" && !input.granted)
      throw new ConflictError("Every member needs app access.");
    if (input.role === ctx.role && input.permission === "role.manage" && !input.granted) {
      throw new ConflictError("You cannot remove your own permission to manage roles.");
    }
    const prev = (
      await tx
        .select()
        .from(roleGrants)
        .where(and(eq(roleGrants.role, input.role), eq(roleGrants.permission, input.permission)))
        .limit(1)
    )[0];
    await tx
      .insert(roleGrants)
      .values({
        tenantId: ctx.tenantId,
        role: input.role,
        permission: input.permission,
        granted: input.granted,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [roleGrants.tenantId, roleGrants.role, roleGrants.permission],
        set: { granted: input.granted, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await record(tx, actor, {
      action: "role.permission_set",
      entityType: "role",
      entityId: input.role,
      before: prev ? { [input.permission]: prev.granted } : { [input.permission]: "default" },
      after: { [input.permission]: input.granted },
    });
    return { ok: true };
  },
});

export const resetRolePermissions = defineAction({
  name: "roles.reset",
  auth: "tenant",
  permission: "role.manage",
  input: z.object({ role: editableRole }),
  probe: () => ({ role: "sales_agent" }),
  handler: async ({ tx, input, actor }) => {
    const removed = await tx
      .delete(roleGrants)
      .where(eq(roleGrants.role, input.role))
      .returning({ permission: roleGrants.permission, granted: roleGrants.granted });
    await record(tx, actor, {
      action: "role.reset",
      entityType: "role",
      entityId: input.role,
      before: Object.fromEntries(removed.map((r) => [r.permission, r.granted])),
    });
    return { removed: removed.length };
  },
});

export const setUserPermission = defineAction({
  name: "roles.setUserPermission",
  auth: "tenant",
  permission: "role.manage",
  input: z.object({ userId: z.uuid(), permission: z.enum(PERMISSIONS), granted: z.boolean() }),
  probe: (b) => ({ userId: b.agentUserId, permission: "lead.read.all", granted: true }),
  handler: async ({ tx, ctx, input, actor }) => {
    const m = (
      await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.tenantId, ctx.tenantId), eq(memberships.userId, input.userId)))
        .limit(1)
    )[0];
    if (!m) throw new NotFoundError();
    if (input.granted) {
      await tx
        .insert(userGrants)
        .values({
          tenantId: ctx.tenantId,
          userId: input.userId,
          permission: input.permission,
          grantedBy: ctx.userId,
        })
        .onConflictDoNothing();
    } else {
      await tx
        .delete(userGrants)
        .where(
          and(eq(userGrants.userId, input.userId), eq(userGrants.permission, input.permission)),
        );
    }
    await record(tx, actor, {
      action: input.granted ? "user.permission_grant" : "user.permission_revoke",
      entityType: "membership",
      entityId: m.id,
      after: { permission: input.permission },
    });
    return { ok: true };
  },
});
