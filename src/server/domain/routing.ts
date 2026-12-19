import "server-only";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import {
  leads,
  memberships,
  roleGrants,
  routingRules,
  teamMembers,
  tenantSettings,
  userGrants,
  type RoutingMatch,
} from "@/server/db/schema";
import { can, resolvePermissions, type Permission, type Role } from "@/server/policy";
import type { InboundChannel, LeadSource } from "@/lib/lead-options";

export type RoutingFacts = {
  channel: InboundChannel | null;
  source: LeadSource;
  sourceId: string | null;
  projectIds: string[];
  localities: string[];
  contactId: string | null;
};

export type RoutingDecision = {
  ownerId: string | null;
  reason: "sticky" | "rule" | "fallback" | "none";
  ruleId?: string;
};

const lc = (v: string) => v.trim().toLowerCase();

/** Every criterion the rule sets must match; an empty rule matches everything. */
export function ruleMatches(m: RoutingMatch, f: RoutingFacts): boolean {
  if (m.channels?.length && (!f.channel || !m.channels.includes(f.channel))) return false;
  if (m.sources?.length && !m.sources.includes(f.source)) return false;
  if (m.sourceIds?.length && (!f.sourceId || !m.sourceIds.includes(f.sourceId))) return false;
  if (m.projectIds?.length && !m.projectIds.some((p) => f.projectIds.includes(p))) return false;
  if (m.localities?.length) {
    const want = m.localities.map(lc);
    if (!f.localities.some((l) => want.some((w) => lc(l).includes(w)))) return false;
  }
  return true;
}

/** Active members who hold `permission`, worked out by the policy module. */
export async function membersWith(tx: Tx, permission: Permission): Promise<string[]> {
  const ms = await tx
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .where(eq(memberships.status, "active"));
  const rg = await tx
    .select({
      role: roleGrants.role,
      permission: roleGrants.permission,
      granted: roleGrants.granted,
    })
    .from(roleGrants);
  const ug = await tx
    .select({ userId: userGrants.userId, permission: userGrants.permission })
    .from(userGrants);
  return ms
    .filter((m) =>
      can(
        {
          userId: m.userId,
          role: m.role as Role,
          teamIds: [],
          permissions: resolvePermissions(
            m.role as Role,
            rg as { role: Role; permission: string; granted: boolean }[],
            ug.filter((g) => g.userId === m.userId).map((g) => g.permission),
          ),
        },
        permission,
      ),
    )
    .map((m) => m.userId);
}

/** Of these user ids, the ones who can take leads now (active members who may read leads). */
async function eligible(tx: Tx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const ok = new Set(await membersWith(tx, "lead.update"));
  return ids.filter((id) => ok.has(id));
}

/**
 * Choose an owner for a new inbound lead:
 * 1. sticky owner (the buyer's earlier lead's owner, if still eligible),
 * 2. the first matching active rule (round robin over its people and team),
 * 3. the firm's fallback owner, else unassigned (managers see it under Unassigned).
 */
export async function routeLead(tx: Tx, f: RoutingFacts): Promise<RoutingDecision> {
  const settings = (await tx.select().from(tenantSettings).limit(1))[0];

  if ((settings?.routingStickyOwner ?? true) && f.contactId) {
    const prev = await tx
      .select({ ownerId: leads.ownerId })
      .from(leads)
      .where(
        and(
          eq(leads.contactId, f.contactId),
          isNull(leads.deletedAt),
          sql`${leads.ownerId} IS NOT NULL`,
        ),
      )
      .orderBy(sql`${leads.createdAt} DESC`)
      .limit(1);
    const owner = prev[0]?.ownerId;
    if (owner && (await eligible(tx, [owner])).length) return { ownerId: owner, reason: "sticky" };
  }

  const rules = await tx
    .select()
    .from(routingRules)
    .where(eq(routingRules.active, true))
    .orderBy(asc(routingRules.position));
  for (const r of rules) {
    if (!ruleMatches(r.match, f)) continue;
    let people = [...r.assigneeIds];
    if (r.teamId) {
      const tm = await tx
        .select({ userId: teamMembers.userId })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, r.teamId))
        .orderBy(asc(teamMembers.userId));
      people.push(...tm.map((t) => t.userId));
    }
    people = await eligible(tx, [...new Set(people)]);
    if (!people.length) continue;
    if (r.strategy === "single") return { ownerId: people[0]!, reason: "rule", ruleId: r.id };
    // Lock the rule row so concurrent leads take turns.
    const locked = await tx.execute<{ cursor: number }>(
      sql`SELECT cursor FROM routing_rules WHERE id = ${r.id} FOR UPDATE`,
    );
    const cursor = locked.rows[0]?.cursor ?? 0;
    const ownerId = people[cursor % people.length]!;
    await tx
      .update(routingRules)
      .set({ cursor: (cursor + 1) % 1_000_000 })
      .where(eq(routingRules.id, r.id));
    return { ownerId, reason: "rule", ruleId: r.id };
  }

  const fb = settings?.routingFallbackOwnerId;
  if (fb && (await eligible(tx, [fb])).length) return { ownerId: fb, reason: "fallback" };
  return { ownerId: null, reason: "none" };
}

/** Members a rule may reference: everyone active except partners and other excluded roles. */
export async function routableMembers(tx: Tx) {
  return eligible(
    tx,
    (
      await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.status, "active"), ne(memberships.role, "channel_partner")))
    ).map((m) => m.userId),
  );
}

export async function assertRoutable(tx: Tx, ids: string[]) {
  if (!ids.length) return true;
  const ok = new Set(await routableMembers(tx));
  return ids.every((i) => ok.has(i));
}
