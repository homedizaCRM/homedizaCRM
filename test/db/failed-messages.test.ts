/**
 * M14 failed-message alerts: a message that fails for good notifies its sender and the lead's owner
 * with a plain reason (no phone anywhere), shows on Today for people who can see the lead, and can
 * be retried only through the same consent and number checks as a new send.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { applyWaStatuses } from "@/server/domain/followups";
import { runMessage } from "@/server/jobs/messages";
import { registry } from "@/server/ops/registry";
import { failReason } from "@/lib/followup-options";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "failed-messages-test" };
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
const row = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows[0] as Record<string, unknown>);
const rows = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);
const newLead = (name: string, phone: string, ownerId: string) => ({
  contact: { name, phone },
  lead: { ownerId },
  consent: { source: "walk_in", purposes: ["servicing", "whatsapp"], confirmed: true },
});

type Day = {
  failed: { id: string; leadId: string; name: string; reason: string }[];
  can: { retry: boolean };
};

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let ownOnly: TenantContext;
let templateId: string;
let badLeadId: string; // the agent's lead; the fake sender cannot reach numbers ending 0000
let failedId: string;

beforeAll(async () => {
  [t, other] = await Promise.all([buildTenant("FailedMsg"), buildTenant("FailedMsgOther")]);
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Msg Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
  ownOnly = {
    ...agent,
    permissions: new Set(
      [...agent.permissions].filter((p) => p !== "lead.read.all" && p !== "lead.read.team"),
    ),
  } as TenantContext;
  ({ id: templateId } = await call<{ id: string }>("templates.create", owner, {
    name: "site_visit_hello",
    label: "Visit hello",
    body: "Hi {{1}}, this is {{2}}.",
    variables: [{ field: "lead.first_name" }, { field: "agent.name" }],
  }));
  badLeadId = (
    await call<{ leadId: string }>(
      "leads.create",
      owner,
      newLead("Bhavin Unreachable", "98251 40000", t.agentUserId),
    )
  ).leadId;
  // The owner sends for the agent's lead: both should hear that it failed.
  ({ id: failedId } = await call<{ id: string }>("messages.send", owner, {
    leadId: badLeadId,
    templateId,
  }));
  expect((await runMessage(t.tenantId, failedId)).status).toBe("failed");
});

describe("reasons", () => {
  it("turns provider codes into reasons, and anything unknown into 'other'", () => {
    expect(failReason("131026 undeliverable")).toBe("not_on_whatsapp");
    expect(failReason("131047 Re-engagement message")).toBe("window");
    expect(failReason("132001 Template name does not exist")).toBe("template");
    expect(failReason("429")).toBe("rate_limit");
    expect(failReason("190")).toBe("auth");
    expect(failReason("no_phone")).toBe("no_phone");
    expect(failReason("network")).toBe("network");
    expect(failReason("strange")).toBe("other");
    expect(failReason(null)).toBe("other");
  });
});

describe("alerts", () => {
  it("notifies the sender and the lead's owner once, with a reason and no phone", async () => {
    const n = await rows(
      "SELECT user_id, data FROM notifications WHERE tenant_id = $1 AND kind = 'message_failed'",
      [t.tenantId],
    );
    expect(n.map((r) => r.user_id).sort()).toEqual([t.ownerUserId, t.agentUserId].sort());
    for (const r of n) {
      expect(r.data).toMatchObject({ messageId: failedId, reason: "not_on_whatsapp" });
      expect(JSON.stringify(r.data)).not.toContain("98251");
    }
    const bell = await call<{ items: { kind: string; href: string; leadName: string | null }[] }>(
      "notifications.list",
      agent,
      {},
    );
    expect(bell.items.find((i) => i.kind === "message_failed")).toMatchObject({
      href: `/leads/${badLeadId}`,
      leadName: "Bhavin Unreachable",
    });
  });

  it("also alerts when a delivery receipt says it failed later", async () => {
    const okLead = (
      await call<{ leadId: string }>(
        "leads.create",
        owner,
        newLead("Komal Receipt", "98251 40011", t.agentUserId),
      )
    ).leadId;
    const { id } = await call<{ id: string }>("messages.send", agent, {
      leadId: okLead,
      templateId,
    });
    expect((await runMessage(t.tenantId, id)).status).toBe("sent");
    const m = await row("SELECT provider_message_id FROM messages WHERE id = $1", [id]);
    await applyWaStatuses(t.tenantId, [
      {
        providerMessageId: String(m.provider_message_id),
        status: "failed",
        at: new Date(),
        error: "131047 Re-engagement message",
      },
    ]);
    const n = await rows(
      "SELECT data FROM notifications WHERE tenant_id = $1 AND kind = 'message_failed' AND lead_id = $2",
      [t.tenantId, okLead],
    );
    expect(n).toHaveLength(1);
    expect(n[0]!.data).toMatchObject({ messageId: id, reason: "window" });
  });
});

describe("today and retry", () => {
  it("lists failures on Today for people who can see the lead", async () => {
    const mine = await call<Day>("followups.myDay", agent, {});
    expect(mine.failed.map((f) => f.id)).toContain(failedId);
    expect(mine.failed.find((f) => f.id === failedId)).toMatchObject({
      name: "Bhavin Unreachable",
      reason: "not_on_whatsapp",
    });
    expect(mine.can.retry).toBe(true);
    expect(JSON.stringify(mine.failed)).not.toContain("98251");
    // Another firm sees nothing of it.
    const theirs = await call<Day>("followups.myDay", other.ownerCtx, {});
    expect(theirs.failed.map((f) => f.id)).not.toContain(failedId);
  });

  it("retries a failed message, audited, and refuses anything else", async () => {
    // Someone who cannot see the lead gets not found.
    const ownerOnlyLead = (
      await call<{ leadId: string }>(
        "leads.create",
        owner,
        newLead("Owner Private", "98251 40022", t.ownerUserId),
      )
    ).leadId;
    const { id: privateMsg } = await call<{ id: string }>("messages.send", owner, {
      leadId: ownerOnlyLead,
      templateId,
    });
    await asAdmin((c) =>
      c.query("UPDATE messages SET status = 'failed', error = 'network' WHERE id = $1", [
        privateMsg,
      ]),
    );
    expect(await err(call("messages.retry", ownOnly, { messageId: privateMsg }))).toBe("not_found");
    // Another firm's message is not found.
    expect(await err(call("messages.retry", other.ownerCtx, { messageId: failedId }))).toBe(
      "not_found",
    );

    await call("messages.retry", agent, { messageId: failedId });
    const m = await row("SELECT status, error, attempts FROM messages WHERE id = $1", [failedId]);
    expect(m).toMatchObject({ status: "queued", error: null, attempts: 0 });
    // Only a failed message can be retried.
    expect(await err(call("messages.retry", agent, { messageId: failedId }))).toBe("validation");
    const a = await rows(
      "SELECT before, after FROM audit_events WHERE tenant_id = $1 AND action = 'message.retry'",
      [t.tenantId],
    );
    expect(a).toHaveLength(1);
    expect(a[0]!.after).toMatchObject({ status: "queued" });
    // It fails again (the number still isn't on WhatsApp) and is back on Today.
    expect((await runMessage(t.tenantId, failedId)).status).toBe("failed");
    const day = await call<Day>("followups.myDay", agent, {});
    expect(day.failed.map((f) => f.id)).toContain(failedId);
  });

  it("will not retry once the buyer has withdrawn WhatsApp consent", async () => {
    const c = await row(
      `SELECT c.id FROM consents c JOIN leads l ON l.contact_id = c.contact_id
        WHERE l.id = $1 AND c.purpose = 'whatsapp'`,
      [badLeadId],
    );
    await call("consents.withdraw", agent, { consentId: c.id });
    expect(await err(call("messages.retry", agent, { messageId: failedId }))).toBe("validation");
    expect((await row("SELECT status FROM messages WHERE id = $1", [failedId])).status).toBe(
      "failed",
    );
  });
});
