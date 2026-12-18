import { PgDialect, pgTable, uuid } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROLE_PERMISSIONS,
  ROLES,
  canAssignRole,
  canManageMember,
  isRoleEditable,
  ownerScope,
  recordScope,
  requiresMfa,
  resolvePermissions,
  type PolicySubject,
  type Role,
} from ".";

const subject = (
  role: Role,
  extra: {
    roleGrants?: { role: Role; permission: string; granted: boolean }[];
    userGrants?: string[];
    teamIds?: string[];
  } = {},
): PolicySubject => ({
  userId: "00000000-0000-7000-8000-000000000001",
  role,
  permissions: resolvePermissions(role, extra.roleGrants ?? [], extra.userGrants ?? []),
  teamIds: extra.teamIds ?? [],
});

const dialect = new PgDialect();
/** Stand-in for the leads table (arrives in M2). */
const leads_owner_stub = pgTable("leads_stub", { ownerUserId: uuid("owner_user_id") }).ownerUserId;

describe("policy", () => {
  it("every role can enter the app; owner has every permission", () => {
    for (const r of ROLES) expect(DEFAULT_ROLE_PERMISSIONS[r]).toContain("app.access");
    const owner = subject("owner", {
      roleGrants: [{ role: "owner", permission: "audit.read", granted: false }],
    });
    expect(owner.permissions.has("audit.read")).toBe(true);
  });

  it("tenant role overrides add and remove permissions; user grants add", () => {
    const agent = subject("sales_agent", {
      roleGrants: [
        { role: "sales_agent", permission: "report.read", granted: true },
        { role: "sales_agent", permission: "lead.create", granted: false },
        { role: "telecaller", permission: "audit.read", granted: true },
      ],
      userGrants: ["lead.read.all", "not.a.permission"],
    });
    expect(agent.permissions.has("report.read")).toBe(true);
    expect(agent.permissions.has("lead.create")).toBe(false);
    expect(agent.permissions.has("audit.read")).toBe(false);
    expect(agent.permissions.has("lead.read.all")).toBe(true);
    expect([...agent.permissions]).not.toContain("not.a.permission");
  });

  it("agents see own + team by default, telecallers and partners own, lead.read.all widens", () => {
    expect(recordScope(subject("sales_agent"))).toBe("team");
    expect(recordScope(subject("telecaller"))).toBe("own");
    expect(recordScope(subject("channel_partner"))).toBe("own");
    expect(recordScope(subject("sales_manager"))).toBe("team");
    expect(recordScope(subject("owner"))).toBe("all");
    expect(recordScope(subject("sales_agent", { userGrants: ["lead.read.all"] }))).toBe("all");
  });

  it("ownerScope builds the right predicate", () => {
    const own = dialect.sqlToQuery(ownerScope(subject("telecaller"), leads_owner_stub));
    expect(own.sql).toContain('"owner_user_id" = $1');
    const team = dialect.sqlToQuery(
      ownerScope(
        subject("sales_manager", { teamIds: ["00000000-0000-7000-8000-0000000000aa"] }),
        leads_owner_stub,
      ),
    );
    expect(team.sql).toContain("team_members");
    expect(team.params).toContain("00000000-0000-7000-8000-0000000000aa");
    // A manager with no team falls back to own records.
    expect(
      dialect.sqlToQuery(ownerScope(subject("sales_manager"), leads_owner_stub)).sql,
    ).not.toContain("team_members");
    expect(dialect.sqlToQuery(ownerScope(subject("admin"), leads_owner_stub)).sql).toBe("true");
  });

  it("2FA is required for owner and admin only", () => {
    expect(ROLES.filter(requiresMfa)).toEqual(["owner", "admin"]);
  });

  it("only owners manage owners; admins cannot create owners", () => {
    expect(canManageMember(subject("admin"), "owner")).toBe(false);
    expect(canManageMember(subject("owner"), "owner")).toBe(true);
    expect(canManageMember(subject("admin"), "sales_agent")).toBe(true);
    expect(canManageMember(subject("sales_agent"), "telecaller")).toBe(false);
    expect(canAssignRole(subject("admin"), "owner")).toBe(false);
    expect(canAssignRole(subject("admin"), "sales_agent")).toBe(true);
    expect(canAssignRole(subject("owner"), "owner")).toBe(true);
    expect(canAssignRole(subject("telecaller"), "sales_agent")).toBe(false);
    expect(isRoleEditable("owner")).toBe(false);
  });
});
