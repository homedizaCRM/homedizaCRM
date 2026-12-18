/**
 * THE access-control module. Every permission decision in the app goes through here.
 * Pure functions only: callers pass a resolved context, so this is easy to test.
 */
import { sql, type SQL, type AnyColumn } from "drizzle-orm";
import { ASSIGNABLE_ROLES, DEFAULT_ROLE_PERMISSIONS, MFA_REQUIRED_ROLES } from "./defaults";
import { isPermission, type Permission, type Role } from "./permissions";

export * from "./permissions";
export { DEFAULT_ROLE_PERMISSIONS, MFA_REQUIRED_ROLES, ASSIGNABLE_ROLES } from "./defaults";

export type PolicySubject = {
  userId: string;
  role: Role;
  permissions: ReadonlySet<Permission>;
  /** Teams the user belongs to or manages. */
  teamIds: readonly string[];
};

export class ForbiddenError extends Error {
  readonly code = "forbidden";
  constructor(readonly permission?: string) {
    super("You do not have access to this.");
  }
}

export class NotFoundError extends Error {
  readonly code = "not_found";
  constructor() {
    super("Not found.");
  }
}

export type RoleGrantRow = { role: Role; permission: string; granted: boolean };

/** Effective permissions = role defaults, adjusted by tenant role overrides, plus user grants. */
export function resolvePermissions(
  role: Role,
  roleGrants: readonly RoleGrantRow[],
  userGrants: readonly string[],
): Set<Permission> {
  const set = new Set<Permission>(DEFAULT_ROLE_PERMISSIONS[role]);
  if (role !== "owner") {
    for (const g of roleGrants) {
      if (g.role !== role || !isPermission(g.permission)) continue;
      if (g.granted) set.add(g.permission);
      else set.delete(g.permission);
    }
  }
  for (const p of userGrants) if (isPermission(p)) set.add(p);
  return set;
}

export function can(s: PolicySubject, permission: Permission): boolean {
  return s.permissions.has(permission);
}

export function assert(s: PolicySubject, permission: Permission): void {
  if (!can(s, permission)) throw new ForbiddenError(permission);
}

/** Owners always hold every permission and a firm must keep at least one. */
export function isOwnerRole(role: Role): boolean {
  return role === "owner";
}

/** Roles whose permission set can be edited in Settings → Roles (the owner role cannot). */
export function isRoleEditable(role: Role): boolean {
  return !isOwnerRole(role);
}

export function requiresMfa(role: Role): boolean {
  return MFA_REQUIRED_ROLES.includes(role);
}

export function canAssignRole(s: PolicySubject, target: Role): boolean {
  return (
    (can(s, "user.invite") || can(s, "user.manage")) && ASSIGNABLE_ROLES[s.role].includes(target)
  );
}

/** Whether an actor may change another member (owners can only be changed by owners). */
export function canManageMember(s: PolicySubject, targetRole: Role): boolean {
  if (!can(s, "user.manage")) return false;
  if (targetRole === "owner") return s.role === "owner";
  return true;
}

export type RecordScope = "all" | "team" | "own";

/** How widely the subject may see owned records (leads, contacts, tasks, visits). */
export function recordScope(s: PolicySubject): RecordScope {
  if (can(s, "lead.read.all")) return "all";
  if (can(s, "lead.read.team")) return "team";
  return "own";
}

/**
 * SQL predicate restricting rows to the subject's scope by an owner column. Every list and get of
 * leads, contacts, tasks and visits must AND this in. Team scope = own rows plus rows owned by
 * anyone in a team the subject belongs to.
 */
export function ownerScope(s: PolicySubject, ownerColumn: AnyColumn): SQL {
  const scope = recordScope(s);
  if (scope === "all") return sql`true`;
  if (scope === "team" && s.teamIds.length > 0) {
    return sql`(${ownerColumn} = ${s.userId} OR ${ownerColumn} IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id IN (${sql.join(
      s.teamIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})))`;
  }
  return sql`${ownerColumn} = ${s.userId}`;
}

/** Whether phone numbers are shown in full to this subject. */
export const canRevealPhone = (s: PolicySubject) => can(s, "contact.phone.reveal");
