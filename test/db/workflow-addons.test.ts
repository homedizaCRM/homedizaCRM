/**
 * M17 workflow add-ons: sweep triggers (lead gone quiet, task overdue, instalment due) start once
 * per case and only for moments after the rule was switched on; runs stop when the task is done,
 * the instalment is paid or someone touches the lead; "hand over" and "move stage" steps are
 * audited and start no other workflows; a test run works on one visible lead, even with the rule
 * off; nothing crosses firms.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { runDueWorkflows } from "@/server/domain/workflows";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const err = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
};
const rows = (sql: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const istDay = (offsetDays: number) =>
  new Date(Date.now() + 330 * 60_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let n = 0;
const newLead = async () => {
  n++;
  return (
    await call<{ leadId: string }>("leads.create", owner, {
      contact: { name: `Addon Buyer ${n}`, phone: `98252 75${String(n).padStart(3, "0")}` },
      lead: { ownerId: t.agentUserId, source: "walk_in" },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    })
  ).leadId;
};
/** Make a rule, switch it on, and pretend it was switched on `hoursAgo` hours ago. */
const make = async (input: object, hoursAgo = 0) => {
  const { id } = await call<{ id: string }>("workflows.create", owner, input);
  await call("workflows.setEnabled", owner, { id, enabled: true });
  if (hoursAgo)
    await rows(`UPDATE workflows SET enabled_at = now() - $2 * interval '1 hour' WHERE id = $1`, [
      id,
      hoursAgo,
    ]);
  return id;
};
const off = (id: string) => call("workflows.setEnabled", owner, { id, enabled: false });
const runsOf = (workflowId: string) =>
  rows("SELECT * FROM workflow_runs WHERE workflow_id = $1 ORDER BY created_at", [workflowId]);

beforeAll(async () => {
  [t, other] = await Promise.all([buildTenant("Addons"), buildTenant("AddonsOther")]);
  owner = t.ownerCtx;
  await off(t.workflowId);
});

describe("switching on", () => {
  it("stamps the moment, so old cases are never replayed", async () => {
    const { id } = await call<{ id: string }>("workflows.create", owner, {
      name: "Quiet",
      trigger: "lead_idle",
      idleDays: 3,
      steps: [{ kind: "notify", delayMinutes: 0, to: "lead_owner", text: "Quiet lead" }],
    });
    let [w] = await rows("SELECT enabled_at, conditions FROM workflows WHERE id = $1", [id]);
    expect(w!.enabled_at).toBeNull();
    expect(w!.conditions).toEqual({ idleDays: 3 });
    await call("workflows.setEnabled", owner, { id, enabled: true });
    [w] = await rows("SELECT enabled_at FROM workflows WHERE id = $1", [id]);
    expect(w!.enabled_at).not.toBeNull();
    await call("workflows.delete", owner, { id });
  });
});

describe("lead gone quiet", () => {
  it("starts once per quiet spell and stops when someone touches the lead", async () => {
    const id = await make(
      {
        name: "Quiet lead",
        trigger: "lead_idle",
        idleDays: 1,
        steps: [
          { kind: "notify", delayMinutes: 0, to: "lead_owner", text: "Quiet for a day" },
          { kind: "notify", delayMinutes: 60, to: "managers", text: "Still quiet" },
        ],
      },
      48,
    );
    const quiet = await newLead();
    const longQuiet = await newLead();
    await rows(`UPDATE leads SET last_activity_at = now() - interval '25 hours' WHERE id = $1`, [
      quiet,
    ]);
    // Quiet long before the rule was switched on: left alone.
    await rows(`UPDATE leads SET last_activity_at = now() - interval '30 days' WHERE id = $1`, [
      longQuiet,
    ]);
    await runDueWorkflows(t.tenantId);
    await runDueWorkflows(t.tenantId);
    const runs = await runsOf(id);
    expect(runs.filter((r) => r.lead_id === longQuiet)).toHaveLength(0);
    const mine = runs.filter((r) => r.lead_id === quiet);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ subject_id: quiet, status: "waiting", step_index: 1 });
    await call("notes.add", owner, { leadId: quiet, body: "Spoke to the buyer" });
    await runDueWorkflows(t.tenantId, later(61));
    const [run] = (await runsOf(id)).filter((r) => r.lead_id === quiet);
    expect(run).toMatchObject({ status: "cancelled", stop_reason: "lead_touched" });
    await off(id);
  });
});

describe("task overdue", () => {
  it("starts once per overdue task and stops when the task is done", async () => {
    const id = await make(
      {
        name: "Late task",
        trigger: "task_overdue",
        overdueHours: 1,
        steps: [
          { kind: "notify", delayMinutes: 0, to: "lead_owner", text: "Task is late" },
          { kind: "notify", delayMinutes: 30, to: "managers", text: "Task still late" },
        ],
      },
      3,
    );
    const leadId = await newLead();
    const [late] = await rows(
      `INSERT INTO tasks (id, tenant_id, lead_id, assignee_id, title, due_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'Call back', now() - interval '2 hours') RETURNING id`,
      [t.tenantId, leadId, t.agentUserId],
    );
    const [old] = await rows(
      `INSERT INTO tasks (id, tenant_id, lead_id, assignee_id, title, due_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'Old one', now() - interval '3 days') RETURNING id`,
      [t.tenantId, leadId, t.agentUserId],
    );
    await runDueWorkflows(t.tenantId);
    await runDueWorkflows(t.tenantId);
    const runs = (await runsOf(id)).filter((r) => r.lead_id === leadId);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ subject_id: late!.id, status: "waiting" });
    expect(runs.some((r) => r.subject_id === old!.id)).toBe(false);
    const bell = await rows(
      `SELECT count(*)::int AS n FROM notifications WHERE lead_id = $1 AND kind = 'workflow'`,
      [leadId],
    );
    expect(bell[0]!.n).toBe(1);
    await rows(`UPDATE tasks SET done_at = now() WHERE id = $1`, [late!.id]);
    await runDueWorkflows(t.tenantId, later(31));
    const [run] = (await runsOf(id)).filter((r) => r.lead_id === leadId);
    expect(run).toMatchObject({ status: "cancelled", stop_reason: "task_done" });
    await off(id);
  });
});

describe("instalment due", () => {
  it("starts for unpaid instalments inside the window and stops once paid", async () => {
    const id = await make(
      {
        name: "Instalment soon",
        trigger: "payment_due",
        dueInDays: 3,
        steps: [
          {
            kind: "task",
            delayMinutes: 0,
            title: "Remind the buyer",
            taskKind: "call",
            priority: "normal",
            dueInHours: 24,
          },
          { kind: "notify", delayMinutes: 60, to: "lead_owner", text: "Was it paid?" },
        ],
      },
      24,
    );
    const add = async (dueOn: string, received = 0) =>
      (
        await rows(
          `INSERT INTO booking_payments (id, tenant_id, booking_id, label, due_on, amount_paise, received_paise)
           VALUES (gen_random_uuid(), $1, $2, 'Instalment', $3, 100000, $4) RETURNING id`,
          [t.tenantId, t.bookingId, dueOn, received],
        )
      )[0]!.id;
    const soon = await add(istDay(2));
    const far = await add(istDay(10));
    const paid = await add(istDay(1), 100000);
    await runDueWorkflows(t.tenantId);
    const runs = await runsOf(id);
    const subjects = runs.map((r) => r.subject_id);
    expect(subjects).toContain(soon);
    expect(subjects).not.toContain(far);
    expect(subjects).not.toContain(paid);
    const run = runs.find((r) => r.subject_id === soon)!;
    const [booking] = await rows("SELECT lead_id FROM bookings WHERE id = $1", [t.bookingId]);
    expect(run.lead_id).toBe(booking!.lead_id);
    expect(run.step_index).toBe(1);
    await rows(`UPDATE booking_payments SET received_paise = amount_paise WHERE id = $1`, [soon]);
    await runDueWorkflows(t.tenantId, later(61));
    const [after] = await rows("SELECT * FROM workflow_runs WHERE id = $1", [run.id]);
    expect(after).toMatchObject({ status: "cancelled", stop_reason: "paid" });
    await off(id);
  });
});

describe("hand over and move stage", () => {
  it("run in a test, are audited, and start no stage workflows", async () => {
    const stages = await rows(
      `SELECT s.id, s.category FROM pipeline_stages s JOIN leads l ON l.pipeline_id = s.pipeline_id
       WHERE l.id = $1 ORDER BY s.position`,
      [t.leadId],
    );
    const target = String(stages.filter((s) => s.category === "open")[1]!.id);
    const stageRule = await make({
      name: "Any stage change",
      trigger: "stage_changed",
      steps: [{ kind: "notify", delayMinutes: 60, to: "managers", text: "Stage moved" }],
    });
    // Built but left off: a test run still works.
    const { id } = await call<{ id: string }>("workflows.create", owner, {
      name: "Hand to the owner",
      trigger: "visit_done",
      steps: [
        { kind: "assign", delayMinutes: 0, userId: t.ownerUserId },
        { kind: "stage", delayMinutes: 60, stageId: target },
      ],
    });
    const leadId = await newLead();
    const res = await call<{ status: string; log: { outcome: string }[] }>(
      "workflows.test",
      owner,
      { id, leadId },
    );
    expect(res.status).toBe("done");
    expect(res.log.map((l) => l.outcome)).toEqual(["done", "done"]);
    const [lead] = await rows("SELECT owner_id, stage_id FROM leads WHERE id = $1", [leadId]);
    expect(lead).toMatchObject({ owner_id: t.ownerUserId, stage_id: target });
    const [run] = await runsOf(id);
    expect(run).toMatchObject({ test: true, lead_id: leadId, status: "done" });
    // The automated stage change started nothing.
    expect((await runsOf(stageRule)).filter((r) => r.lead_id === leadId)).toHaveLength(0);
    const audit = await rows(
      `SELECT action, after FROM audit_events WHERE tenant_id = $1 AND entity_id IN ($2, $3)
       ORDER BY at`,
      [t.tenantId, leadId, id],
    );
    const actions = audit.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(["lead.reassign", "lead.stage_change", "workflow.test"]),
    );
    expect(audit.find((a) => a.action === "lead.reassign")!.after).toMatchObject({
      workflowId: id,
    });
    await off(stageRule);
  });

  it("refuse another firm's member, stage or lead", async () => {
    expect(
      await err(
        call("workflows.create", owner, {
          name: "X",
          trigger: "lead_created",
          steps: [{ kind: "assign", delayMinutes: 0, userId: other.agentUserId }],
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("workflows.create", owner, {
          name: "X",
          trigger: "lead_created",
          steps: [{ kind: "stage", delayMinutes: 0, stageId: other.stageId }],
        }),
      ),
    ).toBe("validation");
    expect(
      await err(call("workflows.test", owner, { id: t.workflowId, leadId: other.leadId })),
    ).toBe("not_found");
    expect(
      await err(call("workflows.test", owner, { id: other.workflowId, leadId: t.leadId })),
    ).toBe("not_found");
  });
});
