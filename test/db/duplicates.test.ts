/**
 * M35 duplicate cleanup: the scan pairs leads by contact, phone, email or full name (never by a
 * lone first name, a crowded value or two closed leads); the review shows masked details of leads
 * in scope only; merging keeps everything (visits, follow-ups, quotes) and is audited; a dismissed
 * pair never returns.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { scanDuplicates, scanDuplicatesIfDue } from "@/server/domain/duplicates";
import { registry } from "@/server/ops/registry";
import type { DuplicatesData } from "@/server/queries/duplicates";
import { nameKey } from "@/lib/duplicates";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const rows = (q: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(q, args)).rows as Record<string, unknown>[]);

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
const L: Record<string, string> = {};

/** A contact (name, optional phone/email blind index) with one lead. */
async function lead(key: string, name: string, h: { phone?: string; email?: string } = {}) {
  const [c] = await rows(
    `INSERT INTO contacts (id, tenant_id, name, phone_hash, email_hash)
     VALUES (gen_random_uuid(), $1, $2, $3, $4) RETURNING id`,
    [t.tenantId, name, h.phone ?? null, h.email ?? null],
  );
  const [l] = await rows(
    `INSERT INTO leads (id, tenant_id, contact_id, pipeline_id, stage_id, owner_id)
     SELECT gen_random_uuid(), tenant_id, $2, pipeline_id, stage_id, owner_id FROM leads WHERE id = $1
     RETURNING id`,
    [t.leadId, c!.id],
  );
  L[key] = String(l!.id);
  return String(c!.id);
}
const pairOf = async (x: string, y: string) => {
  const [a, b] = [L[x]!, L[y]!].sort();
  return (
    await rows("SELECT id, reason, status FROM duplicate_pairs WHERE lead_a = $1 AND lead_b = $2", [
      a,
      b,
    ])
  )[0];
};

beforeAll(async () => {
  t = await buildTenant("Dupes");
  other = await buildTenant("DupesOther");
  owner = t.ownerCtx;
  await lead("p1", "Kiran Joshi", { phone: "hash-phone-1" });
  await lead("p2", "K Joshi", { phone: "hash-phone-1" });
  await lead("e1", "Neha Rao", { email: "hash-email-1" });
  await lead("e2", "Neha R", { email: "hash-email-1" });
  await lead("n1", "Mr. Rohan  Shah");
  await lead("n2", "rohan shah");
  await lead("solo1", "Rahul");
  await lead("solo2", "Rahul");
  const c = await lead("c1", "Same Person");
  // A second lead on the same contact.
  const [l] = await rows(
    `INSERT INTO leads (id, tenant_id, contact_id, pipeline_id, stage_id, owner_id)
     SELECT gen_random_uuid(), tenant_id, $2, pipeline_id, stage_id, owner_id FROM leads WHERE id = $1
     RETURNING id`,
    [t.leadId, c],
  );
  L.c2 = String(l!.id);
  // Nine leads sharing one office line: not a person.
  for (let i = 0; i < 9; i++)
    await lead(`office${i}`, `Office Caller ${i}`, { phone: "hash-office" });
  // Two closed leads with the same name: history, not clutter.
  await lead("x1", "Closed Twin");
  await lead("x2", "Closed Twin");
  await rows("UPDATE leads SET closed_at = now() WHERE id = ANY($1::uuid[])", [[L.x1, L.x2]]);
});

describe("duplicate cleanup", () => {
  it("keys names by their words, without honorifics, and needs two words", () => {
    expect(nameKey("Mr. Rohan  Shah")).toBe("rohan shah");
    expect(nameKey("Smt. Meera Patel")).toBe("meera patel");
    expect(nameKey("Rahul")).toBeNull();
  });

  it("pairs by contact, phone, email and full name; skips lone names, crowds and closed pairs", async () => {
    await withTenant({ tenantId: t.tenantId }, (tx) => scanDuplicates(tx, t.tenantId));
    expect(await pairOf("p1", "p2")).toMatchObject({ reason: "phone", status: "open" });
    expect(await pairOf("e1", "e2")).toMatchObject({ reason: "email", status: "open" });
    expect(await pairOf("n1", "n2")).toMatchObject({ reason: "name", status: "open" });
    expect(await pairOf("c1", "c2")).toMatchObject({ reason: "same_contact", status: "open" });
    expect(await pairOf("solo1", "solo2")).toBeUndefined();
    expect(await pairOf("office0", "office1")).toBeUndefined();
    expect(await pairOf("x1", "x2")).toBeUndefined();
    // Runs at most once every 20 hours on its own.
    expect(await scanDuplicatesIfDue(t.tenantId)).toBeNull();
  });

  it("shows both sides with masked details and suggests which to keep", async () => {
    await rows(
      "INSERT INTO notes (id, tenant_id, lead_id, author_id, body) VALUES (gen_random_uuid(), $1, $2, $3, 'Wants a corner flat')",
      [t.tenantId, L.p2, owner.userId],
    );
    const d = await call<DuplicatesData>("duplicates.list", owner, {});
    const p = d.pairs.find((x) => [x.a.id, x.b.id].sort().join() === [L.p1, L.p2].sort().join())!;
    expect(p.reason).toBe("phone");
    expect(p.suggestKeep).toBe(L.p2);
    expect(d.pairs[0]!.reason).toBe("same_contact");
    expect(JSON.stringify(d)).not.toMatch(/hash-phone|hash-email/);
  });

  it("merging keeps follow-ups, visits and quotes, closes the pair and is audited", async () => {
    await rows(
      `INSERT INTO tasks (id, tenant_id, lead_id, assignee_id, created_by, title, due_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $3, 'Send brochure', now() + interval '1 day')`,
      [t.tenantId, L.p1, owner.userId],
    );
    await rows(
      `INSERT INTO site_visits (id, tenant_id, lead_id, agent_id, scheduled_at, status)
       VALUES (gen_random_uuid(), $1, $2, $3, now() + interval '2 days', 'scheduled')`,
      [t.tenantId, L.p1, owner.userId],
    );
    await rows("UPDATE quotes SET lead_id = $2 WHERE id = $1", [t.quoteId, L.p1]);
    const pair = (await pairOf("p1", "p2"))!;
    await call("duplicates.merge", owner, { pairId: pair.id, keepLeadId: L.p2 });
    expect(await pairOf("p1", "p2")).toMatchObject({ status: "merged" });
    for (const table of ["tasks", "site_visits", "quotes"]) {
      const [r] = await rows(`SELECT count(*)::int AS n FROM ${table} WHERE lead_id = $1`, [L.p1]);
      expect(r!.n, table).toBe(0);
    }
    const [moved] = await rows(
      "SELECT (SELECT count(*)::int FROM tasks WHERE lead_id = $1 AND title = 'Send brochure') AS t, (SELECT count(*)::int FROM quotes WHERE lead_id = $1) AS q",
      [L.p2],
    );
    expect(moved).toEqual({ t: 1, q: 1 });
    const [gone] = await rows("SELECT deleted_at, merged_into_id FROM leads WHERE id = $1", [L.p1]);
    expect(gone!.merged_into_id).toBe(L.p2);
    const acts = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND action IN ('duplicate.merge', 'lead.merge')",
      [t.tenantId],
    );
    expect(acts.map((a) => a.action).sort()).toEqual(["duplicate.merge", "lead.merge"]);
    await expect(
      call("duplicates.merge", owner, { pairId: pair.id, keepLeadId: L.p2 }),
    ).rejects.toThrow(/already dealt with|not found/i);
  });

  it("a dismissed pair never comes back", async () => {
    const pair = (await pairOf("n1", "n2"))!;
    await call("duplicates.dismiss", owner, { pairId: pair.id });
    await call("duplicates.scan", owner, {});
    expect(await pairOf("n1", "n2")).toMatchObject({ status: "dismissed" });
    const [a] = await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'duplicate.dismiss'",
      [t.tenantId],
    );
    expect(a!.after).toMatchObject({ reason: "name" });
  });

  it("refuses a keep lead outside the pair and pairs from another firm", async () => {
    const pair = (await pairOf("e1", "e2"))!;
    await expect(
      call("duplicates.merge", owner, { pairId: pair.id, keepLeadId: L.n1 }),
    ).rejects.toThrow(/one of the two/);
    await expect(call("duplicates.dismiss", other.ownerCtx, { pairId: pair.id })).rejects.toThrow(
      /not found/i,
    );
    expect(await pairOf("e1", "e2")).toMatchObject({ status: "open" });
  });
});
