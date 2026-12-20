/**
 * The leads list's quick-actions panel: one read-only action that loads a lead's stages, follow-ups
 * and recent history, scoped exactly like the lead page.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "quick-test" };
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

type Panel = {
  stageId: string;
  stages: { id: string; name: string; category: string }[];
  followups: { openTasks: { title: string }[]; can: { tasks: boolean } };
  timeline: { kind: string; note: { body: string } | null }[];
  can: { update: boolean };
};

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let leadId: string;

beforeAll(async () => {
  t = await buildTenant("Quick");
  owner = t.ownerCtx;
  // A plain agent: own and team scope only (the fixture grants lead.read.all).
  await asAdmin((c) =>
    c.query("DELETE FROM user_grants WHERE tenant_id = $1 AND user_id = $2", [
      t.tenantId,
      t.agentUserId,
    ]),
  );
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Q Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
  leadId = (
    await call<{ leadId: string }>("leads.create", owner, {
      contact: { name: "Rutvi Desai", phone: "98251 70077" },
      lead: { ownerId: t.ownerUserId },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    })
  ).leadId;
});

describe("leads.quickPanel", () => {
  it("returns stages, follow-ups and recent history, and reflects a stage change and a note", async () => {
    const before = await call<Panel>("leads.quickPanel", owner, { leadId });
    expect(before.can.update).toBe(true);
    expect(before.stages.length).toBeGreaterThan(1);
    expect(before.stages.map((s) => s.id)).toContain(before.stageId);
    expect(before.timeline.map((a) => a.kind)).toContain("created");

    const next = before.stages.find((s) => s.id !== before.stageId && s.category === "open")!;
    await call("leads.changeStage", owner, { leadId, stageId: next.id });
    await call("notes.add", owner, { leadId, body: "Wants a corner flat, call Sunday" });
    await call("tasks.create", owner, {
      leadId,
      title: "Call back about the corner flat",
      dueAt: "2030-01-01T10:00",
    });

    const after = await call<Panel>("leads.quickPanel", owner, { leadId });
    expect(after.stageId).toBe(next.id);
    expect(after.followups.openTasks.map((x) => x.title)).toContain(
      "Call back about the corner flat",
    );
    expect(after.timeline[0]!.kind).not.toBe("created");
    expect(after.timeline.map((a) => a.kind)).toEqual(
      expect.arrayContaining(["stage_changed", "note_added"]),
    );
    expect(after.timeline.some((a) => a.note?.body === "Wants a corner flat, call Sunday")).toBe(
      true,
    );
  });

  it("keeps the history short", async () => {
    for (let i = 0; i < 18; i++) await call("notes.add", owner, { leadId, body: `Note ${i}` });
    const p = await call<Panel>("leads.quickPanel", owner, { leadId });
    expect(p.timeline.length).toBe(15);
  });

  it("is not found for a lead outside the caller's scope", async () => {
    expect(await err(call("leads.quickPanel", agent, { leadId }))).toBe("not_found");
  });

  it("does not leak the phone number", async () => {
    const p = await call<Panel>("leads.quickPanel", owner, { leadId });
    expect(JSON.stringify(p)).not.toContain("9825170077");
  });
});
