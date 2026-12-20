/**
 * M16 workflow builder: rules start switched off; enabled rules start runs from lead events; due
 * steps create tasks, send WhatsApp templates only with consent, and notify; delays, conditions,
 * closing a lead and switching a rule off stop runs; nothing crosses firms.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { runDueWorkflows } from "@/server/domain/workflows";
import { registry } from "@/server/ops/registry";
import { resolvePermissions, type Role } from "@/server/policy";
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
const rows = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);
const as = (base: TenantContext, role: Role): TenantContext => ({
  ...base,
  role,
  permissions: resolvePermissions(role, [], []),
  teamIds: [],
});
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let n = 0;
const newLead = async (consent = true, source = "walk_in") => {
  n++;
  return (
    await call<{ leadId: string }>("leads.create", owner, {
      contact: { name: `Flow Buyer ${n}`, phone: `98251 74${String(n).padStart(3, "0")}` },
      lead: { ownerId: t.agentUserId, source },
      consent: {
        source: "walk_in",
        purposes: consent ? ["servicing", "whatsapp"] : ["servicing"],
        confirmed: true,
      },
    })
  ).leadId;
};
const runsFor = (leadId: string) =>
  rows("SELECT * FROM workflow_runs WHERE lead_id = $1 ORDER BY created_at", [leadId]);
const make = async (input: object) => {
  const { id } = await call<{ id: string }>("workflows.create", owner, input);
  await call("workflows.setEnabled", owner, { id, enabled: true });
  return id;
};
const off = (id: string) => call("workflows.setEnabled", owner, { id, enabled: false });

beforeAll(async () => {
  [t, other] = await Promise.all([buildTenant("Flows"), buildTenant("FlowsOther")]);
  owner = t.ownerCtx;
  // The fixture's own workflow (visit_done) stays out of the way of these tests.
  await off(t.workflowId);
});

describe("rules", () => {
  it("start switched off and are audited", async () => {
    const { id } = await call<{ id: string }>("workflows.create", owner, {
      name: "Welcome",
      trigger: "lead_created",
      steps: [{ kind: "notify", delayMinutes: 0, to: "lead_owner", text: "Call the new lead" }],
    });
    const [w] = await rows("SELECT enabled FROM workflows WHERE id = $1", [id]);
    expect(w!.enabled).toBe(false);
    const leadId = await newLead();
    expect(await runsFor(leadId)).toHaveLength(0);
    await call("workflows.delete", owner, { id });
    const audit = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND entity_id = $2 ORDER BY at",
      [t.tenantId, id],
    );
    expect(audit.map((a) => a.action)).toEqual(["workflow.create", "workflow.delete"]);
  });

  it("refuse another firm's stage or template and empty rules", async () => {
    expect(
      await err(
        call("workflows.create", owner, {
          name: "X",
          trigger: "stage_changed",
          stageId: other.stageId,
          steps: [{ kind: "notify", delayMinutes: 0, to: "managers", text: "x" }],
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("workflows.create", owner, {
          name: "X",
          trigger: "lead_created",
          steps: [{ kind: "whatsapp", delayMinutes: 0, templateId: other.templateId }],
        }),
      ),
    ).toBe("validation");
    expect(
      await err(call("workflows.create", owner, { name: "X", trigger: "lead_created", steps: [] })),
    ).toBe("validation");
  });
});

describe("runs", () => {
  it("creates a task now and a reminder after the wait", async () => {
    const id = await make({
      name: "New lead follow-up",
      trigger: "lead_created",
      sources: ["walk_in"],
      steps: [
        {
          kind: "task",
          delayMinutes: 0,
          title: "Call within the hour",
          taskKind: "call",
          priority: "high",
          dueInHours: 1,
        },
        { kind: "notify", delayMinutes: 60, to: "lead_owner", text: "Did the call happen?" },
      ],
    });
    const leadId = await newLead();
    const other = await newLead(true, "website");
    expect(await runsFor(other)).toHaveLength(0);
    await runDueWorkflows(t.tenantId);
    const task = await rows("SELECT * FROM tasks WHERE lead_id = $1", [leadId]);
    expect(task).toHaveLength(1);
    expect(task[0]).toMatchObject({ title: "Call within the hour", assignee_id: t.agentUserId });
    let [run] = await runsFor(leadId);
    expect(run!.status).toBe("waiting");
    expect(run!.step_index).toBe(1);
    await runDueWorkflows(t.tenantId, later(61));
    [run] = await runsFor(leadId);
    expect(run!.status).toBe("done");
    const note = await rows(
      "SELECT data FROM notifications WHERE lead_id = $1 AND kind = 'workflow' AND user_id = $2",
      [leadId, t.agentUserId],
    );
    expect(note[0]!.data).toMatchObject({ workflowId: id, detail: "Did the call happen?" });
    await off(id);
  });

  it("sends WhatsApp only with consent, without stopping the response clock", async () => {
    const id = await make({
      name: "Welcome message",
      trigger: "lead_created",
      steps: [{ kind: "whatsapp", delayMinutes: 0, templateId: t.templateId }],
    });
    const yes = await newLead(true);
    const no = await newLead(false);
    await runDueWorkflows(t.tenantId);
    const sent = await rows("SELECT sent_by FROM messages WHERE lead_id = $1", [yes]);
    expect(sent).toEqual([{ sent_by: t.agentUserId }]);
    expect(await rows("SELECT id FROM messages WHERE lead_id = $1", [no])).toHaveLength(0);
    const [skipped] = await runsFor(no);
    expect(skipped!.status).toBe("done");
    expect(skipped!.log).toEqual([
      expect.objectContaining({ outcome: "skipped", reason: "no_consent" }),
    ]);
    const [lead] = await rows("SELECT first_responded_at FROM leads WHERE id = $1", [yes]);
    expect(lead!.first_responded_at).toBeNull();
    await off(id);
  });

  it("follows the stage condition and does not double up while waiting", async () => {
    const stages = await rows(
      "SELECT s.id, s.category FROM pipeline_stages s WHERE s.tenant_id = $1 ORDER BY s.position",
      [t.tenantId],
    );
    const open = stages.filter((s) => s.category === "open");
    const target = String(open[1]!.id);
    const id = await make({
      name: "Negotiation nudge",
      trigger: "stage_changed",
      stageId: target,
      steps: [{ kind: "notify", delayMinutes: 120, to: "managers", text: "Check the offer" }],
    });
    const leadId = await newLead();
    await call("leads.changeStage", owner, { leadId, stageId: String(open[2]!.id) });
    expect(await runsFor(leadId)).toHaveLength(0);
    await call("leads.changeStage", owner, { leadId, stageId: target });
    await call("leads.changeStage", owner, { leadId, stageId: String(open[2]!.id) });
    await call("leads.changeStage", owner, { leadId, stageId: target });
    expect(await runsFor(leadId)).toHaveLength(1);
    await off(id);
    const [run] = await runsFor(leadId);
    expect(run).toMatchObject({ status: "cancelled", stop_reason: "workflow_off" });
  });

  it("stops when the lead is closed before a step is due", async () => {
    const id = await make({
      name: "Later check",
      trigger: "lead_created",
      steps: [{ kind: "notify", delayMinutes: 30, to: "lead_owner", text: "Check in" }],
    });
    const leadId = await newLead();
    const [lost] = await rows(
      "SELECT id FROM pipeline_stages WHERE tenant_id = $1 AND category = 'lost' LIMIT 1",
      [t.tenantId],
    );
    await call("leads.changeStage", owner, {
      leadId,
      stageId: String(lost!.id),
      lostReason: "Bought elsewhere",
    });
    await runDueWorkflows(t.tenantId, later(31));
    const [run] = await runsFor(leadId);
    expect(run).toMatchObject({ status: "cancelled", stop_reason: "lead_closed" });
    await off(id);
  });
});

describe("access", () => {
  it("is for Owner and Admin only, and stays inside the firm", async () => {
    const manager = as(owner, "sales_manager");
    expect(await err(call("workflows.list", manager, {}))).toBe("forbidden");
    expect(await err(call("workflows.list", as(owner, "admin"), {}))).toBeNull();
    expect(await err(call("workflows.get", other.ownerCtx, { id: t.workflowId }))).toBe(
      "not_found",
    );
    // Another firm's runner never touches this firm's runs.
    await runDueWorkflows(other.tenantId, later(60 * 24 * 40));
    const [run] = await rows("SELECT status FROM workflow_runs WHERE workflow_id = $1", [
      t.workflowId,
    ]);
    expect(run!.status).not.toBe("done");
  });
});
