/**
 * M4: follow-ups and visits. Tasks, site visits with pickup, WhatsApp templates and delivery
 * status, click-to-call with outcomes, smart lists, My day and retention, through registered ops.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { memberships } from "@/server/db/schema";
import { applyCallStatus, applyWaStatuses, resolveHook } from "@/server/domain/followups";
import { encryptMemberEmail } from "@/server/domain/tenancy";
import { parseStatusWebhook } from "@/server/integrations/whatsapp";
import { parseCallStatus } from "@/server/integrations/telephony";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { runMessage } from "@/server/jobs/messages";
import { registry } from "@/server/ops/registry";
import { toIstLocal } from "@/lib/ist";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, signUp, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "followups-test" };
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
const at = (minutesFromNow: number) => toIstLocal(new Date(Date.now() + minutesFromNow * 60_000));

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let tele: TenantContext;
let leadId: string; // owned by the agent, WhatsApp consent
let quietLeadId: string; // owned by the owner, no WhatsApp consent

const newLead = (name: string, phone: string, purposes: string[], ownerId: string) => ({
  contact: { name, phone },
  lead: { ownerId },
  consent: { source: "walk_in", purposes, confirmed: true },
});

async function addMember(role: "telecaller", name: string) {
  const u = await signUp(
    `${name.toLowerCase().replace(/\s+/g, ".")}.${Date.now()}@example.com`,
    name,
  );
  await withTenant({ tenantId: t.tenantId, userId: t.ownerUserId }, async (tx) =>
    tx.insert(memberships).values({
      id: uuidv7(),
      tenantId: t.tenantId,
      userId: u.userId,
      role,
      emailEnc: await encryptMemberEmail(tx, t.tenantId, u.email),
    }),
  );
  return (await loadTenantContext(
    t.tenantId,
    { userId: u.userId, userName: name, email: u.email, sessionId: u.sessionId },
    meta,
  ))!;
}

const row = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows[0] as Record<string, unknown>);
const audits = (action: string) =>
  asAdmin(
    async (c) =>
      (
        await c.query("SELECT * FROM audit_events WHERE tenant_id = $1 AND action = $2", [
          t.tenantId,
          action,
        ])
      ).rows as Record<string, unknown>[],
  );

beforeAll(async () => {
  t = await buildTenant("Followups");
  other = await buildTenant("Elsewhere4");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Visit Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
  tele = await addMember("telecaller", "Follow Tele");
  leadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Kiran Shah", "98251 40001", ["servicing", "whatsapp"], t.agentUserId),
    )
  ).leadId;
  quietLeadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Meera Joshi", "98251 40002", ["servicing"], t.ownerUserId),
    )
  ).leadId;
});

describe("tasks", () => {
  it("creates, assigns, completes and audits tasks, with timeline and notification", async () => {
    const { id } = await call<{ id: string }>("tasks.create", owner, {
      leadId,
      title: "Call about 3 BHK options",
      kind: "call",
      dueAt: at(-60),
    });
    const tRow = await row("SELECT * FROM tasks WHERE id = $1", [id]);
    expect(tRow.assignee_id).toBe(t.agentUserId); // defaults to the lead owner
    const n = await row(
      "SELECT * FROM notifications WHERE tenant_id = $1 AND user_id = $2 AND kind = 'task_assigned'",
      [t.tenantId, t.agentUserId],
    );
    expect(n).toBeTruthy();
    // The agent sees it in My day as overdue.
    const day = await call<{ overdue: { id: string }[]; today: { id: string }[] }>(
      "followups.myDay",
      agent,
      {},
    );
    expect([...day.overdue, ...day.today].map((x) => x.id)).toContain(id);
    // A telecaller (own scope) cannot see or touch it.
    expect(await err(call("tasks.setDone", tele, { taskId: id, done: true }))).toBe("not_found");
    // An agent can't give a task to someone outside the lead (no reassign permission).
    expect(
      await err(
        call("tasks.create", agent, { leadId, title: "x", dueAt: at(10), assigneeId: tele.userId }),
      ),
    ).toBe("validation");
    await call("tasks.setDone", agent, { taskId: id, done: true });
    expect((await row("SELECT done_at FROM tasks WHERE id = $1", [id])).done_at).not.toBeNull();
    expect((await audits("task.complete")).length).toBe(1);
    const act = await row("SELECT * FROM activities WHERE lead_id = $1 AND kind = 'task_done'", [
      leadId,
    ]);
    expect(act).toBeTruthy();
    // A task in another firm is not found.
    expect(await err(call("tasks.delete", owner, { taskId: other.taskId }))).toBe("not_found");
  });

  it("rejects Aadhaar-like text and malformed times", async () => {
    expect(
      await err(call("tasks.create", owner, { leadId, title: "ID 2345 6789 0123", dueAt: at(5) })),
    ).toBe("validation");
    expect(await err(call("tasks.create", owner, { leadId, title: "ok", dueAt: "tomorrow" }))).toBe(
      "validation",
    );
  });
});

describe("site visits", () => {
  let visitId: string;
  it("schedules a visit with pickup; the address is encrypted, masked in audit, revealed on request", async () => {
    ({ id: visitId } = await call<{ id: string }>("visits.create", owner, {
      leadId,
      scheduledAt: at(24 * 60),
      projectId: t.projectId,
      pickup: true,
      pickupAddress: "B-402 Shilp Residency, Bopal",
      pickupAt: at(24 * 60 - 45),
    }));
    const v = await row("SELECT * FROM site_visits WHERE id = $1", [visitId]);
    expect(v.agent_id).toBe(t.agentUserId);
    expect(String(v.pickup_address_enc)).toMatch(/^v1\./);
    expect(JSON.stringify(v)).not.toContain("Shilp");
    const [created] = await audits("visit.create");
    expect(JSON.stringify(created)).not.toContain("Shilp");
    const r = await call<{ address: string }>("visits.pickupAddress", agent, { visitId });
    expect(r.address).toBe("B-402 Shilp Residency, Bopal");
    expect((await audits("visit.pickup.view")).length).toBe(1);
    expect(await err(call("visits.pickupAddress", tele, { visitId }))).toBe("not_found");
    // Pickup without an address is refused.
    expect(
      await err(call("visits.create", owner, { leadId, scheduledAt: at(60), pickup: true })),
    ).toBe("validation");
  });

  it("confirms, refuses to complete a future visit, reschedules and cancels", async () => {
    await call("visits.setStatus", agent, { visitId, outcome: { status: "confirmed" } });
    expect(
      await err(
        call("visits.setStatus", agent, {
          visitId,
          outcome: { status: "done", interest: "hot" },
        }),
      ),
    ).toBe("validation");
    await call("visits.reschedule", agent, {
      visitId,
      scheduledAt: at(48 * 60),
      projectId: t.projectId,
      pickup: true,
    });
    expect((await row("SELECT status FROM site_visits WHERE id = $1", [visitId])).status).toBe(
      "scheduled",
    );
    const list = await call<{ visits: { id: string }[] }>("visits.list", owner, { range: "week" });
    expect(list.visits.map((x) => x.id)).toContain(visitId);
    await call("visits.setStatus", owner, {
      visitId,
      outcome: { status: "cancelled", reason: "Buyer travelling" },
    });
    expect(
      await err(call("visits.setStatus", owner, { visitId, outcome: { status: "confirmed" } })),
    ).toBe("validation");
  });

  it("records the outcome of a visit that happened", async () => {
    const { id } = await call<{ id: string }>("visits.create", agent, {
      leadId,
      scheduledAt: at(-120),
    });
    await call("visits.setStatus", agent, {
      visitId: id,
      outcome: {
        status: "done",
        interest: "warm",
        rating: 4,
        feedback: "Liked the east-facing unit",
      },
    });
    const v = await row("SELECT * FROM site_visits WHERE id = $1", [id]);
    expect(v.status).toBe("done");
    expect(v.interest).toBe("warm");
  });
});

describe("WhatsApp", () => {
  let templateId: string;
  it("manages templates and checks every placeholder has a value", async () => {
    expect(
      await err(
        call("templates.create", owner, {
          name: "visit_reminder",
          label: "Visit reminder",
          body: "Hi {{1}}, see you at {{2}}",
          variables: [{ field: "lead.first_name" }],
        }),
      ),
    ).toBe("validation");
    expect(await err(call("templates.create", agent, { name: "x", label: "xx", body: "Hi" }))).toBe(
      "forbidden",
    );
    ({ id: templateId } = await call<{ id: string }>("templates.create", owner, {
      name: "visit_reminder",
      label: "Visit reminder",
      body: "Hi {{1}}, this is {{2}} from {{3}}.",
      variables: [{ field: "lead.first_name" }, { field: "agent.name" }, { field: "firm.name" }],
    }));
    expect((await audits("template.create")).length).toBe(1);
  });

  it("needs WhatsApp consent", async () => {
    expect(await err(call("messages.send", owner, { leadId: quietLeadId, templateId }))).toBe(
      "validation",
    );
  });

  it("queues, sends (test sender), stores text encrypted and moves status forward only", async () => {
    const { id } = await call<{ id: string }>("messages.send", agent, { leadId, templateId });
    let m = await row("SELECT * FROM messages WHERE id = $1", [id]);
    expect(m.status).toBe("queued");
    expect(String(m.body_enc)).toMatch(/^v1\./);
    expect(JSON.stringify(m)).not.toContain("Kiran");
    const res = await runMessage(t.tenantId, id);
    expect(res.status).toBe("sent");
    m = await row("SELECT * FROM messages WHERE id = $1", [id]);
    expect(m.status).toBe("delivered");
    const wamid = String(m.provider_message_id);
    // A second runner does nothing (claimed).
    expect((await runMessage(t.tenantId, id)).status).toBe("skipped");
    // Receipts: read moves forward; a late "delivered" doesn't move it back.
    const hook = (status: string) => ({
      entry: [
        { changes: [{ value: { statuses: [{ id: wamid, status, timestamp: "1797638400" }] } }] },
      ],
    });
    expect(await applyWaStatuses(t.tenantId, parseStatusWebhook(hook("read")))).toBe(1);
    expect(await applyWaStatuses(t.tenantId, parseStatusWebhook(hook("delivered")))).toBe(0);
    // Another firm can't move this firm's message.
    expect(await applyWaStatuses(other.tenantId, parseStatusWebhook(hook("failed")))).toBe(0);
    expect((await row("SELECT status FROM messages WHERE id = $1", [id])).status).toBe("read");
    expect((await audits("message.send")).length).toBe(1);
    const f = await call<{ messages: { status: string }[] }>("followups.forLead", agent, {
      leadId,
    });
    expect(f.messages[0]!.status).toBe("read");
  });

  it("marks undeliverable numbers failed without the number in the error", async () => {
    const bad = (
      await call<{ leadId: string }>(
        "leads.create",
        owner,
        newLead("Undeliverable Test", "98251 30000", ["servicing", "whatsapp"], t.ownerUserId),
      )
    ).leadId;
    const { id } = await call<{ id: string }>("messages.send", owner, { leadId: bad, templateId });
    expect((await runMessage(t.tenantId, id)).status).toBe("failed");
    const m = await row("SELECT * FROM messages WHERE id = $1", [id]);
    expect(m.status).toBe("failed");
    expect(String(m.error)).not.toContain("9825130000");
  });

  it("issues a per-firm status webhook token that only resolves in its own firm", async () => {
    await call("integrations.whatsapp", owner, {
      phoneNumberId: "",
      token: "",
      appSecret: "test-app-secret",
    });
    const s = await call<{ whatsapp: { hookUrl: string; appSecretSet: boolean; mode: string } }>(
      "integrations.get",
      owner,
      {},
    );
    expect(s.whatsapp.appSecretSet).toBe(true);
    expect(s.whatsapp.mode).toBe("test");
    const token = s.whatsapp.hookUrl.split("/api/hooks/wa/")[1]!;
    expect((await resolveHook("wa", token, t.tenantId))?.appSecret).toBe("test-app-secret");
    expect(await resolveHook("wa", token, other.tenantId)).toBeNull();
    expect(await resolveHook("wa", `${token}x`, t.tenantId)).toBeNull();
    const settings = await row("SELECT * FROM tenant_settings WHERE tenant_id = $1", [t.tenantId]);
    expect(JSON.stringify(settings)).not.toContain("test-app-secret");
  });
});

describe("calls", () => {
  it("bridges a call only once the agent has a phone, then logs the outcome", async () => {
    expect(await err(call("calls.start", agent, { leadId }))).toBe("validation");
    await call("account.setCallPhone", agent, { phone: "98250 99999" });
    const mem = await row(
      "SELECT phone_enc FROM memberships WHERE user_id = $1 AND tenant_id = $2",
      [t.agentUserId, t.tenantId],
    );
    expect(String(mem.phone_enc)).toMatch(/^v1\./);
    const { id } = await call<{ id: string }>("calls.start", agent, { leadId });
    const c = await row("SELECT * FROM calls WHERE id = $1", [id]);
    expect(c.status).toBe("ringing");
    const [startAudit] = await audits("call.start");
    expect(JSON.stringify(startAudit)).not.toContain("9825140001");
    // The provider's callback updates by its own id.
    const u = parseCallStatus({
      CallSid: String(c.provider_call_id),
      Status: "completed",
      ConversationDuration: "95",
    })!;
    expect(await applyCallStatus(t.tenantId, u)).toBe(1);
    expect(await applyCallStatus(other.tenantId, u)).toBe(0);
    const r = await call<{ taskId: string | null }>("calls.log", agent, {
      leadId,
      callId: id,
      outcome: "visit_planned",
      note: "Wants to see Skyline on Sunday",
      followUp: { dueAt: at(60), title: "Confirm Sunday visit" },
    });
    expect(r.taskId).toBeTruthy();
    const done = await row("SELECT * FROM calls WHERE id = $1", [id]);
    expect(done.duration_seconds).toBe(95);
    expect(done.outcome).toBe("visit_planned");
    expect(await err(call("calls.log", agent, { leadId, callId: id, outcome: "busy" }))).toBe(
      "validation",
    );
  });

  it("an unanswered call does not stop the first-response clock; a conversation does", async () => {
    const fresh = (
      await call<{ leadId: string }>(
        "leads.create",
        owner,
        newLead("Clock Test", "98251 40009", ["servicing"], t.agentUserId),
      )
    ).leadId;
    await call("calls.log", agent, { leadId: fresh, outcome: "no_answer" });
    expect(
      (await row("SELECT first_responded_at FROM leads WHERE id = $1", [fresh])).first_responded_at,
    ).toBeNull();
    await call("calls.log", agent, { leadId: fresh, outcome: "interested", durationMinutes: 4 });
    expect(
      (await row("SELECT first_responded_at FROM leads WHERE id = $1", [fresh])).first_responded_at,
    ).not.toBeNull();
    expect(await err(call("calls.log", tele, { leadId: fresh, outcome: "busy" }))).toBe(
      "not_found",
    );
  });
});

describe("smart lists", () => {
  it("saves personal lists, applies them, and keeps others' lists private", async () => {
    await call("tasks.create", owner, {
      leadId: quietLeadId,
      title: "Send brochure",
      dueAt: at(-30),
    });
    const { id } = await call<{ id: string }>("smartLists.create", owner, {
      name: "Overdue follow-ups",
      filters: { followup: "overdue" },
    });
    const list = await call<{ items: { id: string; overdueTasks: number }[] }>(
      "leads.list",
      owner,
      {
        list: id,
        view: "all",
      },
    );
    expect(list.items.map((i) => i.id)).toContain(quietLeadId);
    expect(list.items.find((i) => i.id === quietLeadId)!.overdueTasks).toBe(1);
    expect(await err(call("leads.list", agent, { list: id }))).toBe("not_found");
    expect(await err(call("smartLists.delete", agent, { listId: id }))).toBe("not_found");
    expect(
      await err(
        call("smartLists.create", agent, { name: "Shared", filters: { tag: "hot" }, shared: true }),
      ),
    ).toBe("validation");
    await call("smartLists.delete", owner, { listId: id });
    expect((await audits("smart_list.delete")).length).toBe(1);
  });
});

describe("retention", () => {
  it("clears old pickup addresses and message text", async () => {
    // Past every visit, including the fixture one in 2030.
    const future = new Date(Date.now() + 1500 * 86_400_000);
    const r = await runRetentionSweep(t.tenantId, future);
    expect(r.pickupAddressesCleared).toBeGreaterThanOrEqual(1);
    expect(r.messageTextCleared).toBeGreaterThanOrEqual(1);
    const left = await row(
      "SELECT count(*)::int AS n FROM site_visits WHERE tenant_id = $1 AND pickup_address_enc IS NOT NULL",
      [t.tenantId],
    );
    expect(left.n).toBe(0);
  });
});
