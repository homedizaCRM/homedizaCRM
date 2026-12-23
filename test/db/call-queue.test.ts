/**
 * M44 telecaller calling queue: own open leads with a number, in order (call-backs due, new leads,
 * unanswered retries after the firm's gap up to its tries, quiet leads with no plan); logging from
 * the queue closes the call-back that brought the lead, books the next one, and clears skips;
 * skipping is per caller; today's numbers per person; firm settings by settings.manage only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { encryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import { contacts, leads, tasks } from "@/server/db/schema";
import { logFromQueue, queueRows, skipLead } from "@/server/domain/call-queue";
import { registry } from "@/server/ops/registry";
import type { CallQueueData, CallTeamData } from "@/server/queries/call-queue";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "queue-test" };
const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const rows = (q: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(q, args)).rows as Record<string, unknown>[]);
const err = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
};
const MIN = 60_000;
const HOUR = 60 * MIN;

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
const actor = () => ({
  tenantId: t.tenantId,
  userId: t.agentUserId,
  kind: "user" as const,
  requestId: "queue-test",
});

let n = 0;
async function newLead(name: string, extra: Partial<typeof leads.$inferInsert> = {}) {
  const id = uuidv7();
  n++;
  await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const contactId = uuidv7();
    await tx.insert(contacts).values({
      id: contactId,
      tenantId: t.tenantId,
      name,
      phoneEnc: await encryptField(
        tx,
        t.tenantId,
        { table: "contacts", column: "phone" },
        `+9198250${String(10000 + n)}`,
      ),
    });
    await tx.insert(leads).values({
      id,
      tenantId: t.tenantId,
      contactId,
      pipelineId: t.pipelineId,
      stageId: t.stageId,
      ownerId: t.agentUserId,
      createdBy: t.ownerUserId,
      source: "walk_in",
      ...extra,
    });
  });
  return id;
}

const order = (now: Date) =>
  withTenant({ tenantId: t.tenantId }, async (tx) =>
    (await queueRows(tx, agent, now, 100)).rows.map((r) => ({
      id: r.id,
      bucket: r.bucket,
      tries: r.tries,
    })),
  );
const bucketOf = async (id: string, now: Date) =>
  (await order(now)).find((r) => r.id === id)?.bucket ?? null;
const log = (leadId: string, outcome: string, now: Date, extra: Record<string, unknown> = {}) =>
  withTenant({ tenantId: t.tenantId, userId: t.agentUserId }, (tx) =>
    logFromQueue(
      tx,
      agent,
      actor(),
      {
        leadId,
        callId: null,
        outcome: outcome as "no_answer",
        note: null,
        durationMinutes: 2,
        callback: null,
        ...extra,
      },
      now,
    ),
  );

beforeAll(async () => {
  t = await buildTenant("Queue");
  other = await buildTenant("QueueOther");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  // Start from an empty queue: the fixture's own leads go to the owner.
  await rows("UPDATE leads SET owner_id = $1 WHERE tenant_id = $2", [t.ownerUserId, t.tenantId]);
});

describe("the calling queue", () => {
  it("puts due call-backs first, then new leads; later call-backs and other owners stay out", async () => {
    const now = new Date();
    const fresh = await newLead("Komal Bhatt");
    const due = await newLead("Mitesh Rana", {
      firstRespondedAt: new Date(now.getTime() - 2 * HOUR),
    });
    const later = await newLead("Naina Joshi", {
      firstRespondedAt: new Date(now.getTime() - HOUR),
    });
    await newLead("Someone Else", { ownerId: t.ownerUserId });
    await newLead("No Number"); // gets a number; remove it below
    await rows(
      "UPDATE contacts SET phone_enc = NULL WHERE id = (SELECT contact_id FROM leads WHERE id = (SELECT id FROM leads WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1))",
      [t.tenantId],
    );
    await withTenant({ tenantId: t.tenantId }, async (tx) => {
      for (const [leadId, at] of [
        [due, now.getTime() - 30 * MIN],
        [later, now.getTime() + 3 * HOUR],
      ] as const)
        await tx.insert(tasks).values({
          id: uuidv7(),
          tenantId: t.tenantId,
          leadId,
          assigneeId: t.agentUserId,
          kind: "call",
          title: "Call back",
          dueAt: new Date(at),
        });
    });
    const q = await order(now);
    expect(q.map((r) => r.bucket)).toEqual(["callback", "new"]);
    expect(q.map((r) => r.id)).toEqual([due, fresh]);

    const mine = await call<CallQueueData>("callQueue.mine", agent, {});
    expect(mine.lead?.id).toBe(due);
    expect(mine.lead?.name).toBe("Mitesh Rana");
    // Agents may see numbers by default; telecallers get the masked one from the same serialiser.
    expect(mine.lead?.phone?.masked).toBe(false);
    expect(mine.lead?.phone?.tel).toMatch(/^\+9198250/);
    expect(mine.counts).toMatchObject({ callback: 1, new: 1 });
    expect(mine.upNext.map((u) => u.name)).toEqual(["Komal Bhatt"]);

    // Logging the call closes the call-back that brought the lead here.
    const r = await log(due, "interested", now);
    expect(r.closedCallbacks).toBe(1);
    expect(await bucketOf(due, new Date(now.getTime() + 86_400_000))).toBeNull();
  });

  it("retries an unanswered lead after the gap, up to the firm's tries", async () => {
    const t0 = new Date();
    const lead = await newLead("Paresh Dave");
    expect(await bucketOf(lead, t0)).toBe("new");
    await log(lead, "no_answer", t0);
    await rows("UPDATE calls SET started_at = $1 WHERE lead_id = $2", [t0, lead]);
    expect(await bucketOf(lead, new Date(t0.getTime() + HOUR))).toBeNull();
    const t1 = new Date(t0.getTime() + 2 * HOUR + MIN);
    expect(await bucketOf(lead, t1)).toBe("retry");
    expect((await order(t1)).find((r) => r.id === lead)?.tries).toBe(1);
    // Two more misses: three tries is the default limit.
    for (const [i, at] of [t1, new Date(t1.getTime() + 2 * HOUR + MIN)].entries()) {
      await log(lead, i ? "switched_off" : "busy", at);
      await rows(
        "UPDATE calls SET started_at = $1 WHERE id = (SELECT id FROM calls WHERE lead_id = $2 ORDER BY created_at DESC LIMIT 1)",
        [at, lead],
      );
    }
    expect(await bucketOf(lead, new Date(t0.getTime() + 8 * HOUR))).toBeNull();
    // Raising the limit brings it back.
    await call("callQueue.settings", owner, { retryMinutes: 120, maxTries: 5, quietDays: 7 });
    expect(await bucketOf(lead, new Date(t0.getTime() + 8 * HOUR))).toBe("retry");
    await call("callQueue.settings", owner, { retryMinutes: 120, maxTries: 3, quietDays: 7 });
  });

  it("a call-back booked from the queue keeps the lead out until it is due", async () => {
    const now = new Date("2026-12-23T09:00:00Z"); // 2:30 pm IST
    const lead = await newLead("Rupal Desai");
    const r = await log(lead, "call_back", now, { callback: { preset: "tomorrow" } });
    expect(r.taskId).toBeTruthy();
    const [task] = await rows("SELECT due_at, kind FROM tasks WHERE id = $1", [r.taskId]);
    expect(new Date(task!.due_at as string).toISOString()).toBe("2026-12-24T05:30:00.000Z");
    expect(task!.kind).toBe("call");
    expect(await bucketOf(lead, new Date("2026-12-24T05:00:00Z"))).toBeNull();
    expect(await bucketOf(lead, new Date("2026-12-24T05:31:00Z"))).toBe("callback");
    // "Call back" needs a time; a time in the past is refused.
    expect(await err(call("callQueue.log", agent, { leadId: lead, outcome: "call_back" }))).toBe(
      "validation",
    );
    expect(
      await err(
        call("callQueue.log", agent, {
          leadId: lead,
          outcome: "call_back",
          callback: { at: "2020-01-01T10:00" },
        }),
      ),
    ).toBe("validation");
  });

  it("wrong numbers leave the queue; quiet leads with no plan come back", async () => {
    const now = new Date();
    const wrong = await newLead("Wrong Number");
    await log(wrong, "wrong_number", now);
    expect(await bucketOf(wrong, new Date(now.getTime() + 20 * 86_400_000))).toBeNull();

    const old = new Date(now.getTime() - 10 * 86_400_000);
    const quiet = await newLead("Quiet Buyer", { firstRespondedAt: old, lastActivityAt: old });
    const planned = await newLead("Planned Buyer", { firstRespondedAt: old, lastActivityAt: old });
    await withTenant({ tenantId: t.tenantId }, (tx) =>
      tx.insert(tasks).values({
        id: uuidv7(),
        tenantId: t.tenantId,
        leadId: planned,
        assigneeId: t.ownerUserId,
        kind: "follow_up",
        title: "Send brochure",
        dueAt: new Date(now.getTime() + 86_400_000),
      }),
    );
    expect(await bucketOf(quiet, now)).toBe("quiet");
    expect(await bucketOf(planned, now)).toBeNull();
  });

  it("skips are per caller, audited, and only for your own leads; other firms can't touch them", async () => {
    const now = new Date();
    const lead = await newLead("Skip Me");
    expect(await bucketOf(lead, now)).toBe("new");
    await call("callQueue.skip", agent, { leadId: lead, reason: "later" });
    expect(await bucketOf(lead, now)).toBeNull();
    expect(await bucketOf(lead, new Date(now.getTime() + 3 * HOUR + MIN))).toBe("new");
    expect((await call<CallQueueData>("callQueue.mine", agent, {})).skipped).toBeGreaterThan(0);
    // The owner can see the lead but it isn't in their queue.
    expect(await err(call("callQueue.skip", owner, { leadId: lead, reason: "later" }))).toBe(
      "validation",
    );
    expect(
      await err(call("callQueue.skip", other.ownerCtx, { leadId: lead, reason: "later" })),
    ).toBe("not_found");
    await call("callQueue.unskip", agent, {});
    expect(await bucketOf(lead, now)).toBe("new");
    // Skipping again replaces the row rather than adding one.
    await withTenant({ tenantId: t.tenantId }, async (tx) => {
      await skipLead(tx, agent, actor(), { leadId: lead, reason: "later" }, now);
      await skipLead(tx, agent, actor(), { leadId: lead, reason: "tomorrow" }, now);
    });
    const skips = await rows("SELECT reason FROM call_queue_skips WHERE lead_id = $1", [lead]);
    expect(skips.map((s) => s.reason)).toEqual(["tomorrow"]);
    // Logging a call clears it.
    await log(lead, "interested", now);
    expect(await rows("SELECT 1 FROM call_queue_skips WHERE lead_id = $1", [lead])).toHaveLength(0);
    const audits = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND action LIKE 'call_queue.%'",
      [t.tenantId],
    );
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(["call_queue.skip", "call_queue.unskip"]),
    );
  });

  it("counts today's calls per person; team numbers need reports; settings need settings.manage", async () => {
    const mine = await call<CallQueueData>("callQueue.mine", agent, {});
    expect(mine.today.calls).toBeGreaterThanOrEqual(5);
    expect(mine.today.reached).toBeGreaterThanOrEqual(2);
    expect(mine.today.callbacks).toBeGreaterThanOrEqual(0);
    expect(mine.can.settings).toBe(false);

    const team = await call<CallTeamData>("callQueue.team", owner, {});
    const a = team.rows.find((r) => r.userId === t.agentUserId);
    expect(a?.calls).toBe(mine.today.calls);
    expect(team.rows.some((r) => r.userId === t.ownerUserId)).toBe(true);
    expect(await err(call("callQueue.team", other.ownerCtx, {}))).toBeNull();
    expect(
      (await call<CallTeamData>("callQueue.team", other.ownerCtx, {})).rows.some(
        (r) => r.userId === t.agentUserId,
      ),
    ).toBe(false);

    expect(
      await err(call("callQueue.settings", agent, { retryMinutes: 60, maxTries: 3, quietDays: 7 })),
    ).toBe("forbidden");
    expect(
      await err(call("callQueue.settings", owner, { retryMinutes: 5, maxTries: 3, quietDays: 7 })),
    ).toBe("validation");
    await call("callQueue.settings", owner, { retryMinutes: 60, maxTries: 4, quietDays: 10 });
    expect((await call<CallQueueData>("callQueue.mine", agent, {})).settings).toEqual({
      retryMinutes: 60,
      maxTries: 4,
      quietDays: 10,
    });
    const [a2] = await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'settings.call_queue' ORDER BY seq DESC LIMIT 1",
      [t.tenantId],
    );
    expect(a2!.after).toEqual({ retryMinutes: 60, maxTries: 4, quietDays: 10 });
  });
});
