/**
 * M34 lead handover: a member's open leads, with their open follow-ups and upcoming visits, go to
 * one person, evenly, or by project; leave cover hands back what is still with the cover on the
 * return day; only people who can work leads take them; everything is audited and announced once.
 */
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { returnDueHandovers } from "@/server/domain/handover";
import { registry } from "@/server/ops/registry";
import type { HandoverPageData } from "@/server/queries/handover";
import { asAdmin } from "../helpers";
import { buildTenant, signUp, type TenantWorld } from "../isolation/fixtures";

const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const rows = (q: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(q, args)).rows as Record<string, unknown>[]);
const DAY = 86_400_000;
const istDay = (ms: number) =>
  new Date(Date.now() + ms + 5.5 * 3_600_000).toISOString().slice(0, 10);

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: string;
let cover: string;
let partner: string;
let agentLeads: string[] = [];

const ownerOf = async (id: string) =>
  String((await rows("SELECT owner_id FROM leads WHERE id = $1", [id]))[0]!.owner_id);
const openOf = async (userId: string) =>
  (
    await rows(
      "SELECT id FROM leads WHERE tenant_id = $1 AND owner_id = $2 AND closed_at IS NULL AND deleted_at IS NULL ORDER BY id",
      [t.tenantId, userId],
    )
  ).map((r) => String(r.id));

/** Give the agent six open leads, one follow-up and one visit tomorrow. */
async function giveAgentWork() {
  for (let i = 0; i < 6; i++)
    await rows(
      `INSERT INTO leads (id, tenant_id, contact_id, pipeline_id, stage_id, owner_id)
       SELECT gen_random_uuid(), tenant_id, contact_id, pipeline_id, stage_id, $2 FROM leads WHERE id = $1`,
      [t.leadId, agent],
    );
  agentLeads = await openOf(agent);
  await rows(
    `INSERT INTO tasks (id, tenant_id, lead_id, assignee_id, created_by, title, due_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $3, 'Call back', now() + interval '1 day')`,
    [t.tenantId, agentLeads[0], agent],
  );
  await rows(
    `INSERT INTO site_visits (id, tenant_id, lead_id, agent_id, scheduled_at, status)
     VALUES (gen_random_uuid(), $1, $2, $3, now() + interval '1 day', 'confirmed')`,
    [t.tenantId, agentLeads[0], agent],
  );
}

beforeAll(async () => {
  t = await buildTenant("Handover");
  other = await buildTenant("HandoverOther");
  owner = t.ownerCtx;
  agent = t.agentUserId;
  partner = String(
    (
      await rows(
        "SELECT user_id FROM memberships WHERE tenant_id = $1 AND role = 'channel_partner'",
        [t.tenantId],
      )
    )[0]!.user_id,
  );
  const c = await signUp(
    `handover.cover.${randomBytes(3).toString("hex")}@example.com`,
    "Cover Agent",
  );
  cover = c.userId;
  await rows(
    "INSERT INTO memberships (id, tenant_id, user_id, role) VALUES (gen_random_uuid(), $1, $2, 'sales_agent')",
    [t.tenantId, cover],
  );
  // The fixtures' running leave cover ends first.
  await rows("UPDATE handovers SET status = 'returned', returned_at = now() WHERE tenant_id = $1", [
    t.tenantId,
  ]);
  await giveAgentWork();
});

describe("lead handover", () => {
  it("previews the person's open leads, follow-ups and upcoming visits, and who can take them", async () => {
    const d = await call<HandoverPageData>("handover.page", owner, { fromUserId: agent });
    expect(d.preview!.counts).toEqual({ leads: agentLeads.length, tasks: 1, visits: 1 });
    const takers = d.preview!.takers.map((p) => p.userId);
    expect(takers).toEqual(expect.arrayContaining([owner.userId, cover]));
    expect(takers).not.toContain(agent);
    expect(takers).not.toContain(partner);
    expect(d.people.find((p) => p.userId === agent)?.openLeads).toBe(agentLeads.length);
  });

  it("leave cover splits the leads evenly and moves the follow-up and visit with them", async () => {
    const r = await call<{ id: string; leads: number; tasks: number; visits: number }>(
      "handover.start",
      owner,
      {
        fromUserId: agent,
        kind: "leave",
        returnOn: istDay(3 * DAY),
        split: "even",
        toUserIds: [owner.userId, cover],
      },
    );
    expect(r).toMatchObject({ leads: agentLeads.length, tasks: 1, visits: 1 });
    expect(await openOf(agent)).toEqual([]);
    const owners = await Promise.all(agentLeads.map(ownerOf));
    expect(owners.filter((o) => o === cover).length).toBeGreaterThan(0);
    expect(owners.filter((o) => o === owner.userId).length).toBeGreaterThan(0);
    const lead0 = await ownerOf(agentLeads[0]!);
    const [task] = await rows(
      "SELECT assignee_id FROM tasks WHERE lead_id = $1 AND title = 'Call back'",
      [agentLeads[0]],
    );
    const [visit] = await rows(
      "SELECT agent_id FROM site_visits WHERE lead_id = $1 AND scheduled_at BETWEEN now() AND now() + interval '2 days'",
      [agentLeads[0]],
    );
    expect(task!.assignee_id).toBe(lead0);
    expect(visit!.agent_id).toBe(lead0);
    // One notification for the cover (not one per lead), none for the person who did it.
    const notes = await rows(
      "SELECT user_id, data FROM notifications WHERE tenant_id = $1 AND kind = 'handover'",
      [t.tenantId],
    );
    expect(notes.map((n) => n.user_id)).toEqual([cover]);
    const audits = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND entity_id = $2",
      [t.tenantId, r.id],
    );
    expect(audits.map((a) => a.action)).toEqual(["handover.start"]);
    const [reassigns] = await rows(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'lead.reassign' AND after->>'handoverId' = $2",
      [t.tenantId, r.id],
    );
    expect(reassigns!.n).toBe(agentLeads.length);
  });

  it("allows one running leave cover per person", async () => {
    await expect(
      call("handover.start", owner, {
        fromUserId: agent,
        kind: "leave",
        returnOn: istDay(5 * DAY),
        split: "one",
        toUserIds: [cover],
      }),
    ).rejects.toThrow(/already running|no open leads/);
  });

  it("bringing it back returns what the cover still holds, with follow-ups and visits", async () => {
    // Meanwhile one lead was given to someone else on purpose: it stays there.
    const kept = agentLeads[agentLeads.length - 1]!;
    const keptOwner = (await ownerOf(kept)) === cover ? owner.userId : cover;
    await rows("UPDATE leads SET owner_id = $2 WHERE id = $1", [kept, keptOwner]);
    const d = await call<HandoverPageData>("handover.page", owner, {});
    const h = d.recent.find((x) => x.status === "active")!;
    expect(h.to.reduce((a, b) => a + b.n, 0)).toBe(agentLeads.length);
    const r = await call<{ returned: number; tasks: number; visits: number }>(
      "handover.return",
      owner,
      { handoverId: h.id },
    );
    expect(r).toEqual({ returned: agentLeads.length - 1, tasks: 1, visits: 1 });
    expect(await ownerOf(kept)).toBe(keptOwner);
    expect((await openOf(agent)).length).toBe(agentLeads.length - 1);
    const [task] = await rows(
      "SELECT assignee_id FROM tasks WHERE lead_id = $1 AND title = 'Call back'",
      [agentLeads[0]],
    );
    expect(task!.assignee_id).toBe(agent);
    const [n] = await rows(
      "SELECT data FROM notifications WHERE tenant_id = $1 AND kind = 'handover' AND user_id = $2",
      [t.tenantId, agent],
    );
    expect(String((n!.data as { detail: string }).detail)).toMatch(/Welcome back/);
    await expect(call("handover.return", owner, { handoverId: h.id })).rejects.toThrow(
      /Only running leave cover/,
    );
  });

  it("splits by project when someone leaves for good, and needs a taker for every project", async () => {
    const mine = await openOf(agent);
    await rows(
      "INSERT INTO lead_projects (tenant_id, lead_id, project_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [t.tenantId, mine[0], t.projectId],
    );
    await expect(
      call("handover.start", owner, {
        fromUserId: agent,
        kind: "leaving",
        split: "project",
        byProject: { [t.projectId]: cover },
      }),
    ).rejects.toThrow(/every project/);
    await call("handover.start", owner, {
      fromUserId: agent,
      kind: "leaving",
      split: "project",
      byProject: { [t.projectId]: cover, none: owner.userId },
    });
    expect(await ownerOf(mine[0]!)).toBe(cover);
    for (const id of mine.slice(1)) expect(await ownerOf(id)).toBe(owner.userId);
    const [h] = await rows(
      "SELECT status, return_at FROM handovers WHERE tenant_id = $1 AND kind = 'leaving'",
      [t.tenantId],
    );
    expect(h).toMatchObject({ status: "done", return_at: null });
  });

  it("hands leave cover back by itself on the return day", async () => {
    await rows("UPDATE leads SET owner_id = $2 WHERE id = ANY($1::uuid[])", [agentLeads, agent]);
    await call("handover.start", owner, {
      fromUserId: agent,
      kind: "leave",
      returnOn: istDay(DAY),
      split: "one",
      toUserIds: [cover],
    });
    expect(await openOf(agent)).toEqual([]);
    expect((await returnDueHandovers(t.tenantId)).handovers).toBe(0);
    const r = await returnDueHandovers(t.tenantId, new Date(Date.now() + 2 * DAY));
    expect(r).toMatchObject({ handovers: 1, returned: agentLeads.length });
    expect((await openOf(agent)).length).toBe(agentLeads.length);
  });

  it("refuses partners as takers, past return days, and people from another firm", async () => {
    await expect(
      call("handover.start", owner, {
        fromUserId: agent,
        kind: "leaving",
        split: "one",
        toUserIds: [partner],
      }),
    ).rejects.toThrow(/can take leads/);
    await expect(
      call("handover.start", owner, {
        fromUserId: agent,
        kind: "leave",
        returnOn: istDay(-DAY),
        split: "one",
        toUserIds: [cover],
      }),
    ).rejects.toThrow(/after today/);
    await expect(call("handover.page", owner, { fromUserId: other.agentUserId })).rejects.toThrow(
      /not found/i,
    );
    await expect(
      call("handover.start", owner, {
        fromUserId: agent,
        kind: "leaving",
        split: "one",
        toUserIds: [other.ownerCtx.userId],
      }),
    ).rejects.toThrow(/can take leads/);
  });
});
