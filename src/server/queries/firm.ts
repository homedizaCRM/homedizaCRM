import "server-only";
import { and, desc, eq, gte, ilike, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { decryptField, decryptOptional } from "@/server/crypto";
import { mapSeq } from "@/lib/async";
import { MEMBER_EMAIL } from "@/server/domain/tenancy";
import {
  auditEvents,
  developers,
  invites,
  memberships,
  privacyNotices,
  projects,
  roleGrants,
  teamMembers,
  teams,
  tenantSettings,
  userGrants,
  users,
} from "@/server/db/schema";
import { defineQuery } from "@/server/ops/define";
import { NotFoundError } from "@/server/ops/errors";
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  ROLES,
  resolvePermissions,
  type Role,
} from "@/server/policy";

export const listMembers = defineQuery({
  name: "members.list",
  auth: "tenant",
  permission: "user.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const rows = await tx
      .select({
        id: memberships.id,
        userId: memberships.userId,
        role: memberships.role,
        status: memberships.status,
        emailEnc: memberships.emailEnc,
        name: users.name,
        createdAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.tenantId, ctx.tenantId))
      .orderBy(memberships.createdAt);
    const team = await tx
      .select({ userId: teamMembers.userId, teamName: teams.name })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId));
    return mapSeq(rows, async (r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      email: (await decryptOptional(tx, ctx.tenantId, MEMBER_EMAIL, r.emailEnc)) ?? "",
      role: r.role,
      status: r.status,
      teams: team.filter((t) => t.userId === r.userId).map((t) => t.teamName),
      isMe: r.userId === ctx.userId,
      joinedAt: r.createdAt,
    }));
  },
});

export const listInvites = defineQuery({
  name: "members.listInvites",
  auth: "tenant",
  permission: "user.invite",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const rows = await tx
      .select()
      .from(invites)
      .where(
        and(
          isNull(invites.acceptedAt),
          isNull(invites.revokedAt),
          gte(invites.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(invites.createdAt));
    return mapSeq(rows, async (r) => ({
      id: r.id,
      email: await decryptField(
        tx,
        ctx.tenantId,
        { table: "invites", column: "email" },
        r.emailEnc,
      ),
      role: r.role,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }));
  },
});

export const listTeams = defineQuery({
  name: "teams.list",
  auth: "tenant",
  permission: "user.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) => {
    const rows = await tx
      .select({
        id: teams.id,
        name: teams.name,
        managerUserId: teams.managerUserId,
        managerName: users.name,
      })
      .from(teams)
      .leftJoin(users, eq(users.id, teams.managerUserId))
      .orderBy(teams.name);
    const members = await tx
      .select({ teamId: teamMembers.teamId, userId: teamMembers.userId, name: users.name })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId));
    return rows.map((t) => ({
      ...t,
      members: members
        .filter((m) => m.teamId === t.id)
        .map((m) => ({ userId: m.userId, name: m.name })),
    }));
  },
});

export const getRoleMatrix = defineQuery({
  name: "roles.matrix",
  auth: "tenant",
  permission: "role.manage",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) => {
    const grants = await tx
      .select({
        role: roleGrants.role,
        permission: roleGrants.permission,
        granted: roleGrants.granted,
      })
      .from(roleGrants);
    const userExtra = await tx
      .select({ userId: userGrants.userId, permission: userGrants.permission, name: users.name })
      .from(userGrants)
      .innerJoin(users, eq(users.id, userGrants.userId));
    const matrix = Object.fromEntries(
      ROLES.map((role) => {
        const effective = resolvePermissions(
          role,
          grants as { role: Role; permission: string; granted: boolean }[],
          [],
        );
        const defaults = new Set(DEFAULT_ROLE_PERMISSIONS[role]);
        return [
          role,
          Object.fromEntries(
            PERMISSIONS.map((p) => [
              p,
              { granted: effective.has(p), isDefault: effective.has(p) === defaults.has(p) },
            ]),
          ),
        ];
      }),
    ) as Record<
      Role,
      Record<(typeof PERMISSIONS)[number], { granted: boolean; isDefault: boolean }>
    >;
    return { matrix, userGrants: userExtra };
  },
});

export const getFirmSettings = defineQuery({
  name: "settings.get",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    if (!s) throw new NotFoundError();
    return { ...s, name: ctx.tenant.name, slug: ctx.tenant.slug };
  },
});

export const listPrivacyNotices = defineQuery({
  name: "privacy.listNotices",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) => tx.select().from(privacyNotices).orderBy(desc(privacyNotices.version)),
});

const auditFilter = z.object({
  q: z.string().trim().max(80).optional(),
  actorUserId: z.uuid().optional(),
  entityType: z.string().trim().max(40).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const listAuditEvents = defineQuery({
  name: "audit.list",
  auth: "tenant",
  permission: "audit.read",
  input: auditFilter,
  probe: (b) => ({ actorUserId: b.ownerUserId }),
  handler: async ({ tx, input }) => {
    const pageSize = 50;
    const where: SQL[] = [];
    if (input.actorUserId) where.push(eq(auditEvents.actorUserId, input.actorUserId));
    if (input.entityType) where.push(eq(auditEvents.entityType, input.entityType));
    if (input.from)
      where.push(gte(auditEvents.at, sql`(${input.from}::date AT TIME ZONE 'Asia/Kolkata')`));
    if (input.to)
      where.push(lte(auditEvents.at, sql`((${input.to}::date + 1) AT TIME ZONE 'Asia/Kolkata')`));
    if (input.q) {
      const like = `%${input.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      where.push(or(ilike(auditEvents.action, like), ilike(auditEvents.entityId, like))!);
    }
    const rows = await tx
      .select({
        id: auditEvents.id,
        at: auditEvents.at,
        action: auditEvents.action,
        entityType: auditEvents.entityType,
        entityId: auditEvents.entityId,
        actorUserId: auditEvents.actorUserId,
        actorKind: auditEvents.actorKind,
        actorName: users.name,
        ip: auditEvents.ip,
        userAgent: auditEvents.userAgent,
        before: auditEvents.before,
        after: auditEvents.after,
        hash: auditEvents.hash,
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(auditEvents.at), desc(auditEvents.seq))
      .limit(pageSize + 1)
      .offset((input.page - 1) * pageSize);
    const entityTypes = (await tx.selectDistinct({ t: auditEvents.entityType }).from(auditEvents))
      .map((r) => r.t)
      .sort();
    return {
      rows: rows.slice(0, pageSize),
      hasMore: rows.length > pageSize,
      page: input.page,
      entityTypes,
    };
  },
});

export const listProjects = defineQuery({
  name: "inventory.listProjects",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) =>
    tx
      .select({
        id: projects.id,
        name: projects.name,
        locality: projects.locality,
        city: projects.city,
        reraNumber: projects.reraNumber,
        status: projects.status,
        propertyType: projects.propertyType,
        bhkOptions: projects.bhkOptions,
        minPricePaise: projects.minPricePaise,
        maxPricePaise: projects.maxPricePaise,
        possessionDate: projects.possessionDate,
        developerName: developers.name,
      })
      .from(projects)
      .leftJoin(developers, eq(developers.id, projects.developerId))
      .orderBy(projects.locality, projects.name),
});

export const getProject = defineQuery({
  name: "inventory.getProject",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.projectId }),
  handler: async ({ tx, input }) => {
    const r = (
      await tx
        .select({ project: projects, developerName: developers.name })
        .from(projects)
        .leftJoin(developers, eq(developers.id, projects.developerId))
        .where(eq(projects.id, input.id))
        .limit(1)
    )[0];
    if (!r) throw new NotFoundError();
    return { ...r.project, developerName: r.developerName };
  },
});
