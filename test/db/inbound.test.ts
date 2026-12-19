/**
 * M3: capture and routing. Source tokens, raw payload storage, processing, dedupe, routing,
 * first-response SLA, notifications and retention, through the domain and registered operations.
 */
import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { leads, memberships } from "@/server/db/schema";
import {
  processInbound,
  receiveInbound,
  resolveSource,
  sweepSla,
  verifyMetaSignature,
  type ResolvedSource,
} from "@/server/domain/inbound";
import { encryptMemberEmail } from "@/server/domain/tenancy";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import { eq } from "drizzle-orm";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, signUp, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "inbound-test" };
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

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let tele: TenantContext;
let web: ResolvedSource;
let webToken: string;

type SourceList = {
  sources: { id: string; channel: string; url: string | null; formUrl: string | null }[];
};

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

const tokenOf = (url: string) => url.split("/api/in/")[1]!;

async function inbound(
  source: ResolvedSource,
  body: Record<string, unknown>,
  externalId: string | null = null,
) {
  const r = await receiveInbound(source, { body }, externalId);
  return { ...r, result: await processInbound(source.tenantId, r.id) };
}

async function leadRow(id: string) {
  return asAdmin(async (c) => (await c.query("SELECT * FROM leads WHERE id = $1", [id])).rows[0]);
}

beforeAll(async () => {
  t = await buildTenant("Inbound");
  other = await buildTenant("Elsewhere");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    {
      userId: t.agentUserId,
      userName: "Inbound Agent",
      email: "agent@example.com",
      sessionId: null,
    },
    meta,
  ))!;
  tele = await addMember("telecaller", "Inbound Tele");
  // The fixture rule would route every lead of the fixture source; clear it for these tests.
  await asAdmin((c) => c.query("DELETE FROM routing_rules WHERE tenant_id = $1", [t.tenantId]));
});

describe("sources and tokens", () => {
  it("creates a web form source whose token resolves only in its own tenant", async () => {
    const { id } = await call<{ id: string }>("inbound.createSource", owner, {
      channel: "web_form",
      name: "Website",
    });
    const list = (await registry.get("inbound.sources")!.invoke(owner, {})) as SourceList;
    const s = list.sources.find((x) => x.id === id)!;
    expect(s.formUrl).toContain("/f/");
    webToken = tokenOf(s.url!);
    expect(webToken.startsWith(`${t.tenantId}.`)).toBe(true);
    web = (await resolveSource(webToken))!;
    expect(web.id).toBe(id);
    // Same secret under another tenant's id, a changed secret, junk: nothing.
    expect(await resolveSource(`${other.tenantId}.${webToken.split(".")[1]}`)).toBeNull();
    expect(await resolveSource(`${webToken.slice(0, -2)}xx`)).toBeNull();
    expect(await resolveSource("not-a-token")).toBeNull();
    // People who can't manage settings don't see secret URLs.
    const agentView = await registry
      .get("inbound.sources")!
      .invoke(agent, {})
      .catch(() => null);
    expect(agentView).toBeNull();
    // The token is never stored in plaintext.
    await asAdmin(async (c) => {
      const row = (await c.query("SELECT * FROM inbound_sources WHERE id = $1", [id])).rows[0];
      expect(JSON.stringify(row)).not.toContain(webToken.split(".")[1]);
    });
  });

  it("rotating the address retires the old token", async () => {
    const { id } = await call<{ id: string }>("inbound.createSource", owner, {
      channel: "webhook",
      name: "Zapier",
    });
    const before = (
      (await registry.get("inbound.sources")!.invoke(owner, {})) as SourceList
    ).sources.find((x) => x.id === id)!;
    await call("inbound.rotateToken", owner, { sourceId: id });
    const after = (
      (await registry.get("inbound.sources")!.invoke(owner, {})) as SourceList
    ).sources.find((x) => x.id === id)!;
    expect(after.url).not.toBe(before.url);
    expect(await resolveSource(tokenOf(before.url!))).toBeNull();
    expect((await resolveSource(tokenOf(after.url!)))?.id).toBe(id);
  });
});

describe("processing and routing", () => {
  let first: string;
  it("stores the payload encrypted, routes round robin and starts the SLA clock", async () => {
    await call("routing.createRule", owner, {
      name: "Website leads",
      match: { sourceIds: [web.id] },
      assigneeIds: [t.agentUserId, tele.userId],
    });
    const a = await inbound(web, {
      name: "Riya Shah",
      phone: "98250 70001",
      consent_whatsapp: "on",
      message: "3 BHK near Motera",
    });
    const b = await inbound(web, { name: "Kunal Rao", phone: "98250 70002" });
    expect(a.result.status).toBe("created");
    expect(b.result.status).toBe("created");
    first = a.result.leadId!;
    const la = await leadRow(first);
    const lb = await leadRow(b.result.leadId!);
    expect(new Set([la.owner_id, lb.owner_id])).toEqual(new Set([t.agentUserId, tele.userId]));
    expect(la.source).toBe("website");
    expect(la.first_response_due_at).not.toBeNull();
    expect(la.first_responded_at).toBeNull();
    await asAdmin(async (c) => {
      const raw = (await c.query("SELECT * FROM inbound_leads WHERE id = $1", [a.id])).rows[0];
      expect(raw.status).toBe("created");
      expect(raw.payload_enc).toMatch(/^v1\./);
      expect(JSON.stringify(raw)).not.toContain("70001");
      const consents = (
        await c.query("SELECT purpose, source FROM consents WHERE contact_id = $1", [la.contact_id])
      ).rows;
      expect(consents.map((x) => x.purpose).sort()).toEqual(["servicing", "whatsapp"]);
      expect(consents[0].source).toBe("form");
      const audit = (
        await c.query("SELECT action, actor_kind, after FROM audit_events WHERE entity_id = $1", [
          first,
        ])
      ).rows;
      expect(audit.find((x) => x.action === "lead.create")?.actor_kind).toBe("webhook");
      expect(JSON.stringify(audit)).not.toContain("70001");
      const n = (
        await c.query("SELECT kind FROM notifications WHERE lead_id = $1 AND user_id = $2", [
          first,
          la.owner_id,
        ])
      ).rows;
      expect(n.map((x) => x.kind)).toEqual(["lead_assigned"]);
      const note = (await c.query("SELECT body FROM notes WHERE lead_id = $1", [first])).rows;
      expect(note[0].body).toBe("3 BHK near Motera");
    });
  });

  it("logs a repeat enquiry on the open lead instead of creating a duplicate", async () => {
    const r = await inbound(web, { name: "Riya S", phone: "+91 98250 70001" });
    expect(r.result).toEqual({ status: "re_enquiry", leadId: first });
    await asAdmin(async (c) => {
      const kinds = (
        await c.query("SELECT kind FROM activities WHERE lead_id = $1", [first])
      ).rows.map((x) => x.kind);
      expect(kinds).toContain("re_enquiry");
    });
  });

  it("gives a returning buyer with no open lead to the earlier owner (sticky)", async () => {
    const la = await leadRow(first);
    const lost = await asAdmin(
      async (c) =>
        (
          await c.query(
            "SELECT id FROM pipeline_stages WHERE tenant_id = $1 AND category = 'lost' LIMIT 1",
            [t.tenantId],
          )
        ).rows[0].id as string,
    );
    await call("leads.changeStage", owner, {
      leadId: first,
      stageId: lost,
      lostReason: "Bought elsewhere",
    });
    const r = await inbound(web, { name: "Riya Shah", phone: "9825070001" });
    expect(r.result.status).toBe("created");
    expect(r.result.leadId).not.toBe(first);
    expect((await leadRow(r.result.leadId!)).owner_id).toBe(la.owner_id);
    await asAdmin(async (c) => {
      const act = (
        await c.query("SELECT data FROM activities WHERE lead_id = $1 AND kind = 'inbound'", [
          r.result.leadId,
        ])
      ).rows[0];
      expect(act.data.routedBy).toBe("sticky");
    });
  });

  it("rejects payloads without contact details or with Aadhaar-like names", async () => {
    expect((await inbound(web, { name: "No Contact" })).result.status).toBe("invalid");
    expect(
      (await inbound(web, { name: "2345 6789 0123", phone: "9825070009" })).result.status,
    ).toBe("invalid");
    await asAdmin(async (c) => {
      const errors = (
        await c.query(
          "SELECT error FROM inbound_leads WHERE tenant_id = $1 AND status = 'invalid'",
          [t.tenantId],
        )
      ).rows.map((x) => x.error);
      expect(errors).toContain("noContact");
      expect(errors).toContain("name");
    });
  });

  it("never stores or processes the same provider id twice", async () => {
    const g = await call<{ id: string }>("inbound.createSource", owner, {
      channel: "missed_call",
      name: "Missed calls",
    });
    const src =
      (await withTenant({ tenantId: t.tenantId }, async () => null), await resolveSourceById(g.id));
    const one = await receiveInbound(
      src,
      { body: { CallFrom: "09825070010", CallSid: "sid-1" } },
      "sid-1",
    );
    const two = await receiveInbound(
      src,
      { body: { CallFrom: "09825070010", CallSid: "sid-1" } },
      "sid-1",
    );
    expect(two).toEqual({ id: one.id, duplicate: true });
    const r1 = await processInbound(t.tenantId, one.id);
    expect(r1.status).toBe("created");
    expect((await leadRow(r1.leadId!)).source).toBe("missed_call");
    expect((await processInbound(t.tenantId, one.id)).status).toBe("skipped");
  });

  it("verifies Meta signatures with the source's app secret", async () => {
    const { id } = await call<{ id: string }>("inbound.createSource", owner, {
      channel: "meta",
      name: "Meta ads",
    });
    await call("inbound.updateSource", owner, {
      sourceId: id,
      name: "Meta ads",
      leadSource: "social",
      active: true,
      appSecret: "app-secret-1",
      pageToken: "fake-page-token",
    });
    const src = await resolveSourceById(id);
    const raw = JSON.stringify({ entry: [] });
    const sig = `sha256=${createHmac("sha256", "app-secret-1").update(raw).digest("hex")}`;
    expect(await verifyMetaSignature(src, raw, sig)).toBe(true);
    expect(await verifyMetaSignature(src, raw, "sha256=00")).toBe(false);
    expect(await verifyMetaSignature(src, `${raw} `, sig)).toBe(false);
    // With a fake page token in tests, the lead fields come from the stub.
    const r = await receiveInbound(src, { body: { leadgenId: "77001" } }, "77001");
    const pr = await processInbound(t.tenantId, r.id);
    const why = await asAdmin(
      async (c) =>
        (await c.query("SELECT error FROM inbound_leads WHERE id = $1", [r.id])).rows[0]?.error,
    );
    expect({ status: pr.status, why }).toEqual({ status: "created", why: null });
  });

  it("sends a test lead from Settings", async () => {
    const { inboundId } = await call<{ inboundId: string }>("inbound.sendTest", owner, {
      sourceId: web.id,
    });
    const r = await call<{ status: string }>("inbound.processTest", owner, { inboundId });
    expect(r.status).toBe("created");
    expect(await err(call("inbound.sendTest", agent, { sourceId: web.id }))).toBe("forbidden");
  });
});

async function resolveSourceById(id: string): Promise<ResolvedSource> {
  return withTenant({ tenantId: t.tenantId }, async (tx) => {
    const { inboundSources } = await import("@/server/db/schema");
    return (await tx.select().from(inboundSources).where(eq(inboundSources.id, id)))[0]!;
  });
}

describe("first-response SLA", () => {
  it("alerts the owner and managers once when the time passes, and stops on the owner's first touch", async () => {
    const r = await inbound(web, { name: "Slow Lead", phone: "9825070020" });
    const leadId = r.result.leadId!;
    const ownerId = (await leadRow(leadId)).owner_id as string;
    await withTenant({ tenantId: t.tenantId }, (tx) =>
      tx
        .update(leads)
        .set({ firstResponseDueAt: new Date(Date.now() - 60_000) })
        .where(eq(leads.id, leadId)),
    );
    expect((await sweepSla(t.tenantId)).breached).toBeGreaterThanOrEqual(1);
    expect((await sweepSla(t.tenantId)).breached).toBe(0);
    await asAdmin(async (c) => {
      const to = (
        await c.query(
          "SELECT user_id FROM notifications WHERE lead_id = $1 AND kind = 'sla_breach'",
          [leadId],
        )
      ).rows.map((x) => x.user_id);
      expect(to).toContain(ownerId);
      expect(to).toContain(t.ownerUserId);
      expect(
        (
          await c.query(
            "SELECT 1 FROM audit_events WHERE entity_id = $1 AND action = 'lead.sla_breach'",
            [leadId],
          )
        ).rowCount,
      ).toBe(1);
    });
    const ownerCtx = ownerId === t.agentUserId ? agent : tele;
    await call("notes.add", ownerCtx, { leadId, body: "Called, will visit Sunday." });
    expect((await leadRow(leadId)).first_responded_at).not.toBeNull();
  });

  it("validates the workday", async () => {
    expect(
      await err(
        call("routing.updateSettings", owner, {
          stickyOwner: true,
          firstResponseMinutes: 15,
          workdayStart: "20:00",
          workdayEnd: "09:00",
        }),
      ),
    ).toBe("validation");
    await call("routing.updateSettings", owner, {
      stickyOwner: false,
      fallbackOwnerId: t.agentUserId,
      firstResponseMinutes: 30,
      workdayStart: "00:00",
      workdayEnd: "23:59",
    });
  });
});

describe("notifications", () => {
  it("lists your own notifications with lead names in scope and marks them read", async () => {
    const mine = (await registry.get("notifications.list")!.invoke(tele, {})) as {
      unread: number;
      items: { id: string; leadName: string | null }[];
    };
    expect(mine.unread).toBeGreaterThan(0);
    expect(mine.items.every((i) => i.leadName)).toBe(true);
    await call("notifications.markRead", tele, {});
    const after = (await registry.get("notifications.list")!.invoke(tele, {})) as {
      unread: number;
    };
    expect(after.unread).toBe(0);
  });
});

describe("retention", () => {
  it("drops raw inbound payloads older than the firm keeps them", async () => {
    await asAdmin((c) =>
      c.query(
        "UPDATE inbound_leads SET received_at = now() - interval '13 months' WHERE tenant_id = $1",
        [t.tenantId],
      ),
    );
    const sweep = await runRetentionSweep(t.tenantId);
    expect(sweep.inboundDeleted).toBeGreaterThan(0);
  });
});
