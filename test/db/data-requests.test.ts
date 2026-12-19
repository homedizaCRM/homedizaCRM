/**
 * M9: DPDP data requests. Recording a request by phone hash (nothing in plaintext), access reports,
 * correction and rejection, erasure (contact anonymised, notes/tasks/timeline gone, booked leads kept
 * under "Erased contact"), permissions and retention.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/data-requests/[id]/report/route";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";
import { istDateKey } from "@/lib/format";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "dpdp-test" };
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
const count = async (sql: string, args: unknown[]) => Number((await row(sql, args)).n);

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let leadId: string;
let bookedLeadId: string;
let contactId: string;
const today = istDateKey(new Date());

beforeAll(async () => {
  t = await buildTenant("Dpdp");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Dpdp Agent", email: "agent@example.com", sessionId: null },
    meta,
  ))!;
  leadId = (
    await call<{ leadId: string }>("leads.create", owner, {
      contact: { name: "Meena Rawal", phone: "98250 81001", email: "meena@example.com" },
      lead: { ownerId: t.agentUserId },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    })
  ).leadId;
  contactId = String((await row("SELECT contact_id FROM leads WHERE id=$1", [leadId])).contact_id);
  await call("notes.add", owner, { leadId, body: "Meena prefers evening calls" });
  await call("tasks.create", owner, { leadId, title: "Call Meena", dueAt: "2030-01-01T10:00" });
  await call("customFields.save", owner, { entity: "lead", label: "Loan needed", type: "boolean" });
  await call("customFields.saveValues", owner, {
    entity: "lead",
    id: leadId,
    values: { loan_needed: true },
  });
  // A second enquiry from the same person that already became a booking.
  bookedLeadId = (
    await call<{ leadId: string }>("leads.create", owner, {
      contact: { name: "Meena Rawal", phone: "98250 81002" },
      lead: { ownerId: t.ownerUserId },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    })
  ).leadId;
  await asAdmin((c) =>
    c.query("UPDATE leads SET contact_id=$1 WHERE id=$2", [contactId, bookedLeadId]),
  );
  await call("units.save", owner, {
    unit: {
      listingKind: "primary",
      projectId: t.projectId,
      towerId: t.towerId,
      unitNumber: "DP-101",
      floor: 1,
      bhk: 2,
      propertyType: "apartment",
      carpetSqft: 900,
      price: "80 L",
    },
  });
  const unitId = String(
    (await row("SELECT id FROM units WHERE tenant_id=$1 AND unit_number='DP-101'", [t.tenantId]))
      .id,
  );
  await call("bookings.create", owner, {
    leadId: bookedLeadId,
    unitId,
    bookedOn: today,
    agreementValue: "80 L",
  });
});

describe("recording requests", () => {
  it("finds the person by phone hash and stores no phone or email anywhere in plaintext", async () => {
    const r = await call<{ id: string; matched: boolean }>("dataRequests.create", owner, {
      kind: "access",
      channel: "email",
      receivedOn: today,
      phone: "+91 98250 81001",
    });
    expect(r.matched).toBe(true);
    const dr = await row("SELECT * FROM data_requests WHERE id=$1", [r.id]);
    expect(dr.contact_id).toBe(contactId);
    expect(JSON.stringify(dr)).not.toContain("8250");
    const a = await row(
      "SELECT after FROM audit_events WHERE tenant_id=$1 AND action='data_request.create' ORDER BY at DESC LIMIT 1",
      [t.tenantId],
    );
    expect(JSON.stringify(a.after)).not.toContain("8250");
  });

  it("records a request even when nobody matches; refuses future dates and Aadhaar in details", async () => {
    const r = await call<{ matched: boolean }>("dataRequests.create", owner, {
      kind: "erasure",
      channel: "phone",
      receivedOn: today,
      email: "nobody@example.com",
    });
    expect(r.matched).toBe(false);
    expect(
      await err(
        call("dataRequests.create", owner, {
          kind: "access",
          channel: "email",
          receivedOn: "2099-01-01",
          leadId,
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("dataRequests.create", owner, {
          kind: "access",
          channel: "email",
          receivedOn: today,
          leadId,
          details: "Aadhaar 2345 6789 0123",
        }),
      ),
    ).toBe("validation");
  });

  it("only privacy managers see and handle requests", async () => {
    expect(await err(call("dataRequests.list", agent, {}))).toBe("forbidden");
    expect(
      await err(
        call("dataRequests.create", agent, {
          kind: "access",
          channel: "email",
          receivedOn: today,
          leadId,
        }),
      ),
    ).toBe("forbidden");
  });
});

describe("access and correction", () => {
  it("the data report has the person's details and is audited", async () => {
    const { id } = await call<{ id: string }>("dataRequests.create", owner, {
      kind: "access",
      channel: "in_person",
      receivedOn: today,
      leadId,
    });
    const data = (await call("dataRequests.report", owner, { id })) as {
      person: { name: string; phone: string; email: string };
      enquiries: unknown[];
      consents: unknown[];
    };
    expect(data.person.name).toBe("Meena Rawal");
    expect(data.person.phone).toBe("+919825081001");
    expect(data.person.email).toBe("meena@example.com");
    expect(data.enquiries.length).toBe(2);
    expect(data.consents.length).toBeGreaterThan(0);
    expect(
      await count(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id=$1 AND action='data_request.report'",
        [t.tenantId],
      ),
    ).toBe(1);
    await call("dataRequests.resolve", owner, {
      id,
      status: "done",
      resolution: "Emailed the report",
    });
    expect(
      await err(call("dataRequests.resolve", owner, { id, status: "rejected", resolution: "x y" })),
    ).toBe("conflict");
  });
});

describe("erasure", () => {
  it("can't be marked done without erasing, and needs ERASE typed", async () => {
    const { id } = await call<{ id: string }>("dataRequests.create", owner, {
      kind: "erasure",
      channel: "email",
      receivedOn: today,
      leadId,
    });
    expect(
      await err(call("dataRequests.resolve", owner, { id, status: "done", resolution: "Done it" })),
    ).toBe("conflict");
    expect(await err(call("dataRequests.erase", owner, { id, confirm: "yes" }))).toBe("validation");
  });

  it("anonymises the contact, clears their records and keeps the booked lead", async () => {
    const [{ id }] = [
      (await row(
        "SELECT id FROM data_requests WHERE tenant_id=$1 AND kind='erasure' AND contact_id=$2 AND status='open'",
        [t.tenantId, contactId],
      )) as { id: string },
    ];
    await call("dataRequests.erase", owner, { id, confirm: "ERASE" });

    const c = await row("SELECT * FROM contacts WHERE id=$1", [contactId]);
    expect(c.name).toBe("Erased contact");
    for (const k of ["phone_enc", "phone_hash", "email_enc", "email_hash", "pan_enc", "city"])
      expect(c[k]).toBeNull();
    expect(c.custom).toEqual({});
    expect(c.anonymized_at).not.toBeNull();

    expect(
      await count("SELECT count(*)::int AS n FROM notes WHERE lead_id = ANY($1)", [
        [leadId, bookedLeadId],
      ]),
    ).toBe(0);
    expect(
      await count("SELECT count(*)::int AS n FROM tasks WHERE lead_id = ANY($1)", [
        [leadId, bookedLeadId],
      ]),
    ).toBe(0);
    expect(
      await count("SELECT count(*)::int AS n FROM activities WHERE lead_id = ANY($1)", [
        [leadId, bookedLeadId],
      ]),
    ).toBe(0);
    expect(
      await count(
        "SELECT count(*)::int AS n FROM consents WHERE contact_id=$1 AND withdrawn_at IS NULL",
        [contactId],
      ),
    ).toBe(0);

    const plain = await row("SELECT deleted_at, custom FROM leads WHERE id=$1", [leadId]);
    expect(plain.deleted_at).not.toBeNull();
    expect(plain.custom).toEqual({});
    const booked = await row("SELECT deleted_at FROM leads WHERE id=$1", [bookedLeadId]);
    expect(booked.deleted_at).toBeNull();
    expect(
      await count("SELECT count(*)::int AS n FROM bookings WHERE lead_id=$1", [bookedLeadId]),
    ).toBe(1);

    const dr = await row("SELECT status, resolved_at FROM data_requests WHERE id=$1", [id]);
    expect(dr.status).toBe("done");
    const a = await row(
      "SELECT after FROM audit_events WHERE tenant_id=$1 AND action='data_request.erase' ORDER BY at DESC LIMIT 1",
      [t.tenantId],
    );
    expect(a.after).toMatchObject({ leads: 2, keptForInvoices: 1 });
    expect(JSON.stringify(a.after)).not.toContain("Meena");

    // The erased person can't be found by phone again, and a second erase is refused.
    const again = await call<{ matched: boolean }>("dataRequests.create", owner, {
      kind: "access",
      channel: "email",
      receivedOn: today,
      phone: "98250 81001",
    });
    expect(again.matched).toBe(false);
    expect(await err(call("dataRequests.erase", owner, { id, confirm: "ERASE" }))).toBe("conflict");
  });
});

describe("retention", () => {
  it("deletes closed requests after three years and keeps open ones", async () => {
    const old = await row(
      `INSERT INTO data_requests (id, tenant_id, kind, channel, status, received_on, due_on, resolved_at)
       VALUES (gen_random_uuid(), $1, 'access', 'email', 'done', '2022-01-01', '2022-01-31', now() - interval '37 months')
       RETURNING id`,
      [t.tenantId],
    );
    const r = await runRetentionSweep(t.tenantId);
    expect(r.dataRequestsDeleted).toBeGreaterThanOrEqual(1);
    expect(await count("SELECT count(*)::int AS n FROM data_requests WHERE id=$1", [old.id])).toBe(
      0,
    );
    expect(
      await count(
        "SELECT count(*)::int AS n FROM data_requests WHERE tenant_id=$1 AND status='open'",
        [t.tenantId],
      ),
    ).toBeGreaterThan(0);
  });
});
