/**
 * M2: leads and contacts. Encryption, masking, scope, duplicates, merge, reassign, documents,
 * import and retention, all through the registered operations (the same path the UI uses).
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { memberships } from "@/server/db/schema";
import { encryptMemberEmail } from "@/server/domain/tenancy";
import { runImport } from "@/server/domain/imports";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import "@/app/api/files/[id]/route";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, signUp, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "leads-test" };
const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const json = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));
const err = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
};

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let telecaller: TenantContext;
let partner: TenantContext;

async function member(role: "telecaller" | "channel_partner", name: string) {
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

const newLead = (name: string, phone: string, extra: Record<string, unknown> = {}) => ({
  contact: {
    name,
    phone,
    email: `${name.split(" ")[0]!.toLowerCase()}.${phone.replace(/\D/g, "").slice(-4)}@example.com`,
  },
  lead: { budgetMin: "85 L", budgetMax: "1.2 Cr", bhk: [3], tags: ["hot"], ...extra },
  consent: { source: "walk_in", purposes: ["servicing", "marketing"], confirmed: true },
});

beforeAll(async () => {
  t = await buildTenant("Leads");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Leads Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
  telecaller = await member("telecaller", "Tele Caller");
  partner = await member("channel_partner", "Partner Broker");
});

describe("create, encryption and masking", () => {
  let leadId: string;
  it("creates a lead with encrypted PII, consent and audit", async () => {
    const r = await call<{ status: string; leadId: string; contactId: string }>(
      "leads.create",
      owner,
      newLead("Ishaan Mehta", "98250 11111", { ownerId: t.agentUserId }),
    );
    expect(r.status).toBe("created");
    leadId = r.leadId;
    await asAdmin(async (c) => {
      const row = (await c.query("SELECT * FROM contacts WHERE id = $1", [r.contactId])).rows[0];
      expect(row.phone_enc).toMatch(/^v1\./);
      expect(row.email_enc).toMatch(/^v1\./);
      expect(JSON.stringify(row)).not.toContain("9825011111");
      expect(JSON.stringify(row)).not.toContain("ishaan.1111@example.com");
      const consents = (
        await c.query("SELECT purpose FROM consents WHERE contact_id = $1", [r.contactId])
      ).rows;
      expect(consents.map((x) => x.purpose).sort()).toEqual(["marketing", "servicing"]);
      const audit = (
        await c.query(
          "SELECT action, after FROM audit_events WHERE tenant_id = $1 AND entity_id = ANY($2)",
          [t.tenantId, [r.contactId, r.leadId]],
        )
      ).rows;
      expect(audit.map((a) => a.action).sort()).toEqual(["contact.create", "lead.create"]);
      const text = JSON.stringify(audit);
      expect(text).not.toContain("9825011111");
      expect(text).toContain("98XXXXXX11");
      const lead = (await c.query("SELECT budget_min_paise FROM leads WHERE id = $1", [r.leadId]))
        .rows[0];
      expect(lead.budget_min_paise).toBe("850000000");
    });
  });

  it("shows the full number only with contact.phone.reveal", async () => {
    const full = await call<{
      contact: { phone: { display: string; masked: boolean; tel: string | null } };
    }>("leads.get", owner, { leadId });
    expect(full.contact.phone).toMatchObject({ masked: false, tel: "+919825011111" });
    // The agent owns the lead; strip reveal to see the masked serialiser.
    const masked = {
      ...agent,
      permissions: new Set([...agent.permissions].filter((p) => p !== "contact.phone.reveal")),
    };
    const m = await call<{
      contact: { phone: { display: string; tel: string | null }; email: { display: string } };
    }>("leads.get", masked as TenantContext, { leadId });
    expect(m.contact.phone.display).toBe("98XXXXXX11");
    expect(m.contact.phone.tel).toBeNull();
    expect(json(m)).not.toContain("9825011111");
    expect(m.contact.email.display).not.toContain("ishaan@");
  });

  it("rejects Aadhaar numbers in free text and bad phones", async () => {
    expect(
      await err(call("leads.create", owner, newLead("Test Person 2345 6789 0123", "9825011112"))),
    ).toBe("validation");
    expect(await err(call("leads.create", owner, newLead("Test Person", "12345")))).toBe(
      "validation",
    );
    expect(
      await err(
        call("leads.create", owner, {
          ...newLead("No Consent", "9825011113"),
          consent: { source: "walk_in", purposes: ["servicing"], confirmed: false },
        }),
      ),
    ).toBe("validation");
  });
});

describe("scope", () => {
  let teleLead: string;
  let partnerLead: string;
  it("own / team / all and channel partner registrations", async () => {
    teleLead = (
      await call<{ leadId: string }>(
        "leads.create",
        telecaller,
        newLead("Tara Joshi", "9825022222"),
      )
    ).leadId;
    partnerLead = (
      await call<{ leadId: string }>(
        "leads.register",
        partner,
        newLead("Partner Buyer", "9825033333"),
      )
    ).leadId;
    const list = async (ctx: TenantContext) =>
      (
        await call<{ items: { id: string; name: string }[] }>("leads.list", ctx, { view: "all" })
      ).items.map((i) => i.name);
    // Telecaller (own scope) sees only their own lead.
    expect(await list(telecaller)).toEqual(["Tara Joshi"]);
    expect(await err(call("leads.get", telecaller, { leadId: t.leadId }))).toBe("not_found");
    // Partner sees what they registered, unassigned, with source channel_partner.
    expect(await list(partner)).toEqual(["Partner Buyer"]);
    const p = await call<{ lead: { ownerId: string | null; source: string } }>("leads.get", owner, {
      leadId: partnerLead,
    });
    expect(p.lead).toMatchObject({ ownerId: null, source: "channel_partner" });
    // Partner cannot see firm leads or update them.
    expect(await err(call("leads.get", partner, { leadId: teleLead }))).toBe("not_found");
    expect(await err(call("leads.update", partner, { leadId: partnerLead, tags: ["x"] }))).toBe(
      "forbidden",
    );
    // Owner (all) sees everything.
    expect(await list(owner)).toEqual(
      expect.arrayContaining(["Tara Joshi", "Partner Buyer", "Ishaan Mehta"]),
    );
    // Search is scoped too.
    const s = await call<{ title: string }[]>("search.command", telecaller, { q: "Ishaan" });
    expect(s.filter((x) => x.title === "Ishaan Mehta")).toEqual([]);
  });

  it("partners cannot register a buyer the firm already has", async () => {
    expect(await err(call("leads.register", partner, newLead("Again", "9825022222")))).toBe(
      "validation",
    );
  });
});

describe("duplicates, merge and reassign", () => {
  it("warns on a duplicate phone, then merges and moves history", async () => {
    const a = await call<{ leadId: string; contactId: string }>(
      "leads.create",
      owner,
      newLead("Rhea Shah", "9825044444", { localities: ["Motera"] }),
    );
    const dup = await call<{ status: string; matches: { leadId: string }[] }>(
      "leads.create",
      owner,
      newLead("Rhea S", "+91 98250 44444", { localities: ["Sabarmati"] }),
    );
    expect(dup.status).toBe("duplicate");
    expect(dup.matches[0]?.leadId).toBe(a.leadId);
    const b = await call<{ leadId: string; contactId: string }>("leads.create", owner, {
      ...newLead("Rhea S", "+91 98250 44444", { localities: ["Sabarmati"] }),
      allowDuplicate: true,
    });
    await call("notes.add", owner, { leadId: b.leadId, body: "Prefers a high floor" });
    const detail = await call<{ duplicates: { visible: { leadId: string }[] } }>(
      "leads.get",
      owner,
      {
        leadId: a.leadId,
      },
    );
    expect(detail.duplicates.visible.map((v) => v.leadId)).toContain(b.leadId);

    expect(
      await err(call("leads.merge", agent, { survivorId: a.leadId, mergedId: b.leadId })),
    ).toBe("forbidden");
    await call("leads.merge", owner, { survivorId: a.leadId, mergedId: b.leadId });
    const after = await call<{
      lead: { localities: string[] };
      timeline: { kind: string; note: { body: string } | null }[];
    }>("leads.get", owner, { leadId: a.leadId });
    expect(after.lead.localities.sort()).toEqual(["Motera", "Sabarmati"]);
    expect(after.timeline.some((x) => x.note?.body === "Prefers a high floor")).toBe(true);
    expect(after.timeline.some((x) => x.kind === "merged")).toBe(true);
    expect(await err(call("leads.get", owner, { leadId: b.leadId }))).toBe("not_found");
    await asAdmin(async (c) => {
      expect((await c.query("SELECT 1 FROM contacts WHERE id = $1", [b.contactId])).rowCount).toBe(
        0,
      );
      expect(
        (await c.query("SELECT 1 FROM lead_merges WHERE merged_lead_id = $1", [b.leadId])).rowCount,
      ).toBe(1);
      expect(
        (
          await c.query(
            "SELECT 1 FROM audit_events WHERE action = 'lead.merge' AND entity_id = $1",
            [a.leadId],
          )
        ).rowCount,
      ).toBe(1);
    });
  });

  it("bulk reassigns within scope and audits each lead", async () => {
    const ids: string[] = [];
    for (const [n, p] of [
      ["Bulk One", "9825055551"],
      ["Bulk Two", "9825055552"],
    ] as const)
      ids.push((await call<{ leadId: string }>("leads.create", owner, newLead(n, p))).leadId);
    expect(await err(call("leads.reassign", agent, { leadIds: ids, ownerId: t.agentUserId }))).toBe(
      "forbidden",
    );
    const r = await call<{ changed: number }>("leads.reassign", owner, {
      leadIds: ids,
      ownerId: t.agentUserId,
    });
    expect(r.changed).toBe(2);
    await asAdmin(async (c) => {
      const n = (
        await c.query(
          "SELECT count(*)::int AS n FROM audit_events WHERE action = 'lead.reassign' AND entity_id = ANY($1)",
          [ids],
        )
      ).rows[0].n;
      expect(n).toBe(2);
    });
    // A non-member cannot be made owner.
    expect(await err(call("leads.reassign", owner, { leadIds: ids, ownerId: uuidv7() }))).toBe(
      "validation",
    );
  });

  it("changes stage with a closed date and audit", async () => {
    const l = (
      await call<{ leadId: string }>("leads.create", owner, newLead("Stage Mover", "9825066666"))
    ).leadId;
    const d = await call<{ stages: { id: string; category: string }[] }>("leads.get", owner, {
      leadId: l,
    });
    const won = d.stages.find((s) => s.category === "won")!;
    await call("leads.changeStage", owner, { leadId: l, stageId: won.id });
    await asAdmin(async (c) => {
      expect(
        (await c.query("SELECT closed_at FROM leads WHERE id = $1", [l])).rows[0].closed_at,
      ).not.toBeNull();
    });
  });
});

describe("documents", () => {
  it("accepts a real PDF, rejects a disguised file, audits views", async () => {
    const pdf = new File([new TextEncoder().encode("%PDF-1.4 test")], "Ishaan PAN.pdf", {
      type: "application/pdf",
    });
    const fake = new File([new TextEncoder().encode("MZ not a pdf")], "x.pdf", {
      type: "application/pdf",
    });
    const leadId = (
      await call<{ leadId: string }>("leads.create", owner, newLead("Doc Owner", "9825077777"))
    ).leadId;
    const up = await call<{ id: string }>("attachments.upload", owner, {
      leadId,
      kind: "document",
      file: pdf,
    });
    expect(
      await err(call("attachments.upload", owner, { leadId, kind: "document", file: fake })),
    ).toBe("validation");
    await asAdmin(async (c) => {
      const row = (await c.query("SELECT * FROM attachments WHERE id = $1", [up.id])).rows[0];
      expect(row.storage_key).toMatch(new RegExp(`^tenant/${t.tenantId}/docs/`));
      expect(row.file_name_enc).toMatch(/^v1\./);
      expect(JSON.stringify(row)).not.toContain("Ishaan PAN");
    });
    const body = await registry.get("files.open")!.invoke(owner, { id: up.id });
    expect(String(body)).toContain("%PDF");
    // Out of scope: the telecaller cannot open it.
    expect(await err(registry.get("files.open")!.invoke(telecaller, { id: up.id }))).toBe(
      "not_found",
    );
    await asAdmin(async (c) => {
      expect(
        (
          await c.query(
            "SELECT 1 FROM audit_events WHERE action = 'attachment.view' AND entity_id = $1",
            [leadId],
          )
        ).rowCount,
      ).toBe(1);
    });
  });
});

describe("import", () => {
  it("maps, dedupes, imports with consent, and rejects Aadhaar rows", async () => {
    const csv = [
      "Customer Name,Mobile,Budget,BHK,Area,Remarks",
      "Kunal Vora,9825088881,85 L,3,Motera,Wants east facing",
      "Kunal Vora,9825088881,85 L,3,Motera,Repeated in file",
      "Rhea Shah,9825044444,1 Cr,3,Motera,Already a contact",
      "No Phone,,,,,",
      "Aadhaar Holder 2345 6789 0123,9825088882,,,,",
      "Zoya Khan,+91 98250 88883,1.1 Cr,2/3,Sabarmati;Motera,",
    ].join("\n");
    const up = await call<{ id: string }>("imports.upload", owner, {
      file: new File([csv], "leads.csv", { type: "text/csv" }),
    });
    const got = await call<{ import: { mapping: Record<string, number>; headers: string[] } }>(
      "imports.get",
      owner,
      {
        importId: up.id,
      },
    );
    expect(got.import.mapping).toMatchObject({ name: 0, phone: 1, bhk: 3, localities: 4, note: 5 });
    const d = await call<{ stages: { id: string }[] }>("leads.formOptions", owner, {});
    const counts = await call<Record<string, number>>("imports.preview", owner, {
      importId: up.id,
      mapping: { ...got.import.mapping, budgetMax: 2 },
      defaults: {
        ownerId: t.agentUserId,
        stageId: d.stages[0]!.id,
        source: "portal",
        consentSource: "import",
        consentPurposes: ["servicing"],
        duplicateMode: "skip",
      },
    });
    expect(counts).toEqual({ new: 2, duplicate: 1, invalid: 3 });
    expect(await err(call("imports.commit", owner, { importId: up.id, confirmed: false }))).toBe(
      "validation",
    );
    await call("imports.commit", owner, { importId: up.id, confirmed: true });
    const res = await runImport(t.tenantId, up.id);
    expect(res.processed).toBe(2);
    // A second run (worker after the inline run) does nothing.
    expect((await runImport(t.tenantId, up.id)).processed).toBe(0);
    const done = await call<{ import: { status: string; counts: Record<string, number> } }>(
      "imports.get",
      owner,
      {
        importId: up.id,
      },
    );
    expect(done.import.status).toBe("done");
    expect(done.import.counts).toMatchObject({ imported: 2, skipped: 4 });
    await asAdmin(async (c) => {
      const leads = (
        await c.query(
          `SELECT l.id, l.owner_id, l.source, l.bhk, l.localities, l.budget_max_paise, c.name,
             (SELECT count(*)::int FROM consents k WHERE k.contact_id = c.id AND k.source = 'import') AS consents
           FROM leads l JOIN contacts c ON c.id = l.contact_id WHERE l.import_id = $1 ORDER BY c.name`,
          [up.id],
        )
      ).rows;
      expect(leads.map((l) => l.name)).toEqual(["Kunal Vora", "Zoya Khan"]);
      expect(
        leads.every(
          (l) => l.owner_id === t.agentUserId && l.source === "portal" && l.consents === 1,
        ),
      ).toBe(true);
      expect(leads[1].bhk).toEqual([2, 3]);
      expect(leads[1].localities).toEqual(["Sabarmati", "Motera"]);
      expect(leads[0].budget_max_paise).toBe("850000000");
      // No plaintext phone or Aadhaar anywhere in the import tables.
      const raw = JSON.stringify(
        (await c.query("SELECT * FROM lead_import_rows WHERE import_id = $1", [up.id])).rows,
      );
      expect(raw).not.toContain("9825088881");
      expect(raw).not.toContain("2345 6789 0123");
      const errs = (
        await c.query(
          "SELECT error FROM lead_import_rows WHERE import_id = $1 AND error IS NOT NULL",
          [up.id],
        )
      ).rows.map((r) => r.error);
      expect(errs.sort()).toEqual(["aadhaar", "inFile", "noContact"]);
    });
  });

  it("rejects files that are not spreadsheets", async () => {
    const bin = new File([new Uint8Array([0, 1, 2, 3, 0, 5])], "x.csv", { type: "text/csv" });
    expect(await err(call("imports.upload", owner, { file: bin }))).toBe("validation");
  });
});

describe("retention", () => {
  it("purges deleted leads after 30 days, their contacts and old import rows", async () => {
    const r = await call<{ leadId: string; contactId: string }>(
      "leads.create",
      owner,
      newLead("Gone Soon", "9825099999"),
    );
    await call("leads.delete", owner, { leadId: r.leadId });
    // Not yet: deleted today.
    let sweep = await runRetentionSweep(t.tenantId);
    await asAdmin(async (c) => {
      expect((await c.query("SELECT 1 FROM leads WHERE id = $1", [r.leadId])).rowCount).toBe(1);
    });
    sweep = await runRetentionSweep(t.tenantId, new Date(Date.now() + 40 * 86_400_000));
    expect(sweep.leadsPurged).toBeGreaterThanOrEqual(1);
    expect(sweep.importRowsDeleted).toBeGreaterThan(0);
    await asAdmin(async (c) => {
      expect((await c.query("SELECT 1 FROM leads WHERE id = $1", [r.leadId])).rowCount).toBe(0);
      expect((await c.query("SELECT 1 FROM contacts WHERE id = $1", [r.contactId])).rowCount).toBe(
        0,
      );
      expect(
        (await c.query("SELECT 1 FROM consents WHERE contact_id = $1", [r.contactId])).rowCount,
      ).toBe(0);
    });
  });
});

describe("pipeline settings", () => {
  it("adds, renames, reorders and deletes stages, moving leads", async () => {
    const p = await call<{ id: string; stages: { id: string; name: string; leads: number }[] }>(
      "pipelines.get",
      owner,
      {},
    );
    const added = await call<{ id: string }>("pipelines.addStage", owner, {
      pipelineId: p.id,
      name: "Booking form",
      category: "open",
      tone: "violet",
    });
    expect(
      await err(call("pipelines.addStage", owner, { pipelineId: p.id, name: "booking FORM" })),
    ).toBe("validation");
    expect(await err(call("pipelines.addStage", agent, { pipelineId: p.id, name: "Nope" }))).toBe(
      "forbidden",
    );
    await call("pipelines.moveStage", owner, { stageId: added.id, direction: "up" });
    const first = p.stages[0]!;
    const res = await call<{ leadsMoved: number }>("pipelines.deleteStage", owner, {
      stageId: first.id,
      moveToStageId: added.id,
    });
    expect(res.leadsMoved).toBe(first.leads);
    const after = await call<{ stages: { name: string }[] }>("pipelines.get", owner, {});
    expect(after.stages.map((s) => s.name)).not.toContain(first.name);
  });
});
