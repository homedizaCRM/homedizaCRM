/**
 * THE access-control module. Every permission decision in the app goes through here.
 * Pure functions only: callers pass a resolved context, so this is easy to test.
 */
import { sql, type SQL, type AnyColumn } from "drizzle-orm";
import {
  ASSIGNABLE_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  FREE_SEAT_ROLES,
  MFA_REQUIRED_ROLES,
} from "./defaults";
import { isPermission, type Permission, type Role } from "./permissions";

export * from "./permissions";
export {
  DEFAULT_ROLE_PERMISSIONS,
  MFA_REQUIRED_ROLES,
  ASSIGNABLE_ROLES,
  BILLING_CONTACT_ROLES,
  FREE_SEAT_ROLES,
} from "./defaults";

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

/**
 * M23: whose targets and progress the subject sees on the Team page. Incentive staff (Accounts)
 * see everyone, because they pay everyone; others follow their lead scope (own, team or all).
 */
export function targetScope(s: PolicySubject, userColumn: AnyColumn): SQL {
  if (can(s, "incentive.manage")) return sql`true`;
  return ownerScope(s, userColumn);
}

/**
 * M44: whose calling numbers the subject sees. People with reports see those in their lead scope
 * (own, team or all); everyone else sees only their own.
 */
export function callStatsScope(s: PolicySubject, userColumn: AnyColumn): SQL {
  if (can(s, "report.read")) return ownerScope(s, userColumn);
  return sql`${userColumn} = ${s.userId}`;
}

/** M44: outside channel partners aren't listed in team call numbers unless they made calls. */
export const listedInCallStats = (role: Role) => !FREE_SEAT_ROLES.includes(role);

/** M23: outside channel partners don't get sales targets or incentives from the firm. */
export function canHaveTargets(role: Role): boolean {
  return !FREE_SEAT_ROLES.includes(role);
}

/** M23: incentive amounts are seen by incentive staff for everyone, by others for themselves. */
export function incentiveScope(s: PolicySubject, userColumn: AnyColumn): SQL {
  if (can(s, "incentive.manage")) return sql`true`;
  return sql`${userColumn} = ${s.userId}`;
}

/**
 * M24: cost per lead, visit and booking compares the firm's whole ad spend with lead counts, so it
 * needs the firm-wide lead view as well as reports.
 */
export const canSeeAdRoi = (s: PolicySubject) => can(s, "report.read") && recordScope(s) === "all";
/** M40: the owner dashboard is firm-wide numbers, so only people who see every lead get it. */
export const canSeeFirmOverview = (s: PolicySubject) =>
  can(s, "report.read") && can(s, "lead.read") && recordScope(s) === "all";

/** M24: a campaign is changed, sent or cancelled by whoever made it, or by someone firm-wide. */
export const canEditCampaign = (s: PolicySubject, createdBy: string) =>
  can(s, "campaign.manage") && (createdBy === s.userId || recordScope(s) === "all");

/**
 * Bookings carry money and buyer names. `booking.manage` (managers, accounts, admins) and
 * `lead.read.all` see every booking; everyone else sees bookings they own or their team owns, like
 * leads. Fetching one outside scope returns not found.
 */
export function bookingScope(s: PolicySubject, ownerColumn: AnyColumn): SQL {
  if (can(s, "booking.manage")) return sql`true`;
  return ownerScope(s, ownerColumn);
}

/**
 * M43: pre-launch EOIs carry a token amount and a buyer. Those who see every booking
 * (`booking.manage`) see every EOI, so the launch-day queue is complete for them; everyone else
 * sees the EOIs of leads they can see.
 */
export function eoiScope(
  s: PolicySubject,
  leadCols: { ownerId: AnyColumn | SQL; createdBy: AnyColumn | SQL; deletedAt: AnyColumn | SQL },
): SQL {
  if (can(s, "booking.manage")) return sql`true`;
  return leadScope(s, leadCols);
}

/**
 * THE lead visibility rule. Every list, lookup, search and get of leads (and of the contacts, notes,
 * documents and timeline hanging off them) must AND this in. Own scope also includes the leads the
 * subject registered (createdBy), which is how channel partners see their buyers. Soft-deleted and
 * merged-away leads are never visible.
 */
export function leadScope(
  s: PolicySubject,
  cols: { ownerId: AnyColumn | SQL; createdBy: AnyColumn | SQL; deletedAt: AnyColumn | SQL },
): SQL {
  const own = sql`(${cols.ownerId} = ${s.userId} OR ${cols.createdBy} = ${s.userId})`;
  const live = sql`${cols.deletedAt} IS NULL`;
  const scope = recordScope(s);
  if (scope === "all") return live;
  if (scope === "team" && s.teamIds.length > 0) {
    return sql`(${live} AND (${own} OR ${cols.ownerId} IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id IN (${sql.join(
      s.teamIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}))))`;
  }
  return sql`(${live} AND ${own})`;
}

/**
 * Contacts are visible through a lead the subject can see. `contactId` is the contact id column of
 * the outer query. Property owners have their own rule (`ownerContactScope`); a person who is both
 * an owner and a buyer is reached through each rule separately.
 */
export function contactScope(s: PolicySubject, contactId: AnyColumn | SQL): SQL {
  if (recordScope(s) === "all") return sql`true`;
  const inner = leadScope(s, {
    ownerId: sql.raw("l.owner_id"),
    createdBy: sql.raw("l.created_by"),
    deletedAt: sql.raw("l.deleted_at"),
  });
  return sql`EXISTS (SELECT 1 FROM leads l WHERE l.contact_id = ${contactId} AND ${inner})`;
}

/**
 * Property owners (landlords and resale sellers, M11): contacts marked with `owner_since`. Visible
 * firm-wide to `owner.read`; nobody else sees an owner except through a lead of their own.
 */
export function ownerContactScope(s: PolicySubject, contactId: AnyColumn | SQL): SQL {
  if (!can(s, "owner.read")) return sql`false`;
  return sql`EXISTS (SELECT 1 FROM contacts oc WHERE oc.id = ${contactId} AND oc.owner_since IS NOT NULL)`;
}

/** Owner details on a listing (name, masked phone, link) need `owner.read`. */
export const canSeeOwners = (s: PolicySubject) => can(s, "owner.read");

/**
 * Who may add or edit a listing: project (primary) units need `inventory.manage`; resale and
 * rental listings also `owner.manage`, so agents can list homes they source from owners.
 */
export function canSaveListing(s: PolicySubject, kind: "primary" | "resale" | "rental"): boolean {
  if (can(s, "inventory.manage")) return true;
  return kind !== "primary" && can(s, "owner.manage");
}

/** Whether the subject can add leads (staff) or register buyers (channel partners). */
export const canCreateLead = (s: PolicySubject) =>
  can(s, "lead.create") || can(s, "channel.lead.register");

/** Channel partners register buyers; everything else about a lead is staff work. */
export const isPartnerOnly = (s: PolicySubject) =>
  can(s, "channel.lead.register") && !can(s, "lead.create");

/** M29: the WhatsApp inbox is staff work on leads in scope; outside channel partners don't get it. */
/** M44: the calling queue is for staff who work their own leads, not outside channel partners. */
export const canUseCallQueue = (s: PolicySubject) => can(s, "lead.update") && !isPartnerOnly(s);
export const canUseInbox = (s: PolicySubject) => can(s, "lead.read") && !isPartnerOnly(s);

/** Whether phone numbers are shown in full to this subject. */
export const canRevealPhone = (s: PolicySubject) => can(s, "contact.phone.reveal");

/**
 * Custom field values (M8) follow the permission of the record they sit on. Record scope (lead
 * scope, booking scope) is applied by the caller when it loads the record.
 */
const CUSTOM_PERMS = {
  lead: { read: "lead.read", edit: "lead.update" },
  contact: { read: "lead.read", edit: "lead.update" },
  project: { read: "inventory.read", edit: "inventory.manage" },
  unit: { read: "inventory.read", edit: "inventory.manage" },
  booking: { read: "booking.read", edit: "booking.manage" },
} as const satisfies Record<string, { read: Permission; edit: Permission }>;

export function canCustom(
  s: PolicySubject,
  entity: keyof typeof CUSTOM_PERMS,
  mode: "read" | "edit",
): boolean {
  return can(s, CUSTOM_PERMS[entity][mode]);
}

/** Reports saved for the whole firm (not just yourself) are managed by firm admins. */
export const canShareReports = (s: PolicySubject) => can(s, "settings.manage");

/** Exports need export.run plus the permission for what is exported. */
export function canExport(
  s: PolicySubject,
  entity: "leads" | "report" | "collections" | "expenses",
): boolean {
  if (!can(s, "export.run")) return false;
  if (entity === "collections") return can(s, "invoice.read");
  if (entity === "expenses") return canSeeExpenses(s);
  return entity === "leads" ? can(s, "lead.export") : can(s, "report.read");
}

/** M47: the expenses list is for whoever records expenses or sees the firm's profit. */
export function canSeeExpenses(s: PolicySubject): boolean {
  return can(s, "expense.manage") || can(s, "finance.read");
}

/** Someone who runs HomedizaCRM itself, resolved from `platform_admins` by the context loader. */
export type PlatformSubject = { userId: string; platformAdmin: boolean };

/**
 * The platform view (every firm's plan) is for platform admins only. Anyone else gets not found,
 * so the page does not reveal that it exists.
 */
export function assertPlatformAdmin(s: PlatformSubject): void {
  if (!s.platformAdmin) throw new NotFoundError();
}
