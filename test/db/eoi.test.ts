/**
 * M43 pre-launch EOI: the project's EOI window and default token; EOIs get the next queue number,
 * one active per buyer and project, only while the window is open; agents take EOIs but only
 * booking managers refund or allot; allotting goes in queue order unless "out of turn" is ticked,
 * books the flat with the token as the received payment, and every step is audited.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { contacts, leads, units } from "@/server/db/schema";
import { eraseEoiNotes } from "@/server/domain/eoi";
import { registry } from "@/server/ops/registry";
import type { EoiBoardData, LeadEoisData } from "@/server/queries/eoi";
import { istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "eoi-test" };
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
const today = istDateKey(new Date());

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;

const audits = async (action: string) =>
  Number(
    (
      await rows(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2",
        [t.tenantId, action],
      )
    )[0]!.n,
  );
const board = () => call<EoiBoardData>("eoi.board", owner, { projectId: t.projectId });

async function newLead(name: string) {
  const id = uuidv7();
  await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const contactId = uuidv7();
    await tx.insert(contacts).values({ id: contactId, tenantId: t.tenantId, name });
    await tx.insert(leads).values({
      id,
      tenantId: t.tenantId,
      contactId,
      pipelineId: t.pipelineId,
      stageId: t.stageId,
      ownerId: t.agentUserId,
      createdBy: t.ownerUserId,
      source: "walk_in",
    });
  });
  return id;
}

async function freeUnit(n: string, floor: number, bhk: number) {
  const id = uuidv7();
  await withTenant({ tenantId: t.tenantId }, (tx) =>
    tx.insert(units).values({
      id,
      tenantId: t.tenantId,
      projectId: t.projectId,
      towerId: t.towerId,
      unitNumber: n,
      floor,
      bhk,
      pricePaise: 9_000_000_00n,
      status: "available",
    }),
  );
  return id;
}

const eoi = (leadId: string, extra: Record<string, unknown> = {}) => ({
  leadId,
  projectId: t.projectId,
  token: "2 L",
  paidOn: today,
  mode: "cheque",
  reference: "CHQ 220011",
  bhk: [3],
  towerId: null,
  floorBand: "high",
  budgetMax: "1 Cr",
  notes: "Wants east facing.",
  ...extra,
});

let second: string;
let third: string;
let secondEoi: string;
let thirdEoi: string;

beforeAll(async () => {
  t = await buildTenant("Eoi");
  other = await buildTenant("EoiOther");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  second = await newLead("Hetal Parikh");
  third = await newLead("Jignesh Soni");
});

describe("the EOI window", () => {
  it("the owner sets it; agents can't; tokens outside ₹1,000 – ₹1 Cr are refused", async () => {
    await call("eoi.settings", owner, {
      projectId: t.projectId,
      open: true,
      token: "2 L",
      launchOn: "2027-02-15",
    });
    const b = await board();
    expect(b.project.eoiOpen).toBe(true);
    expect(b.project.eoiTokenPaise).toBe(2_00_000_00n);
    expect(b.project.launchOn).toBe("2027-02-15");
    expect(await audits("project.eoi_settings")).toBe(1);
    expect(
      await err(
        call("eoi.settings", agent, {
          projectId: t.projectId,
          open: false,
          token: "",
          launchOn: "",
        }),
      ),
    ).toBe("forbidden");
    expect(
      await err(
        call("eoi.settings", owner, {
          projectId: t.projectId,
          open: true,
          token: "500",
          launchOn: "",
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("eoi.settings", owner, {
          projectId: other.projectId,
          open: true,
          token: "",
          launchOn: "",
        }),
      ),
    ).toBe("not_found");
  });
});

describe("taking EOIs", () => {
  it("gives the next queue number, one active per buyer, and logs it", async () => {
    const a = await call<{ queueNo: number; label: string; id: string }>(
      "eoi.create",
      agent,
      eoi(second),
    );
    expect(a.queueNo).toBe(2); // the fixture's EOI is #001
    expect(a.label).toBe("#002");
    secondEoi = a.id;
    const b = await call<{ queueNo: number; id: string }>(
      "eoi.create",
      agent,
      eoi(third, { bhk: [2] }),
    );
    expect(b.queueNo).toBe(3);
    thirdEoi = b.id;
    expect(await err(call("eoi.create", agent, eoi(second)))).toBe("validation");
    expect(await audits("eoi.create")).toBe(2);
    const [act] = await rows("SELECT data FROM activities WHERE lead_id = $1 AND kind = 'eoi'", [
      second,
    ]);
    expect((act!.data as { queue: string }).queue).toBe("#002");
    const l = await call<LeadEoisData>("eoi.forLead", agent, { leadId: second });
    expect(l.rows.map((r) => r.label)).toEqual(["#002"]);
    expect(l.projects.some((p) => p.id === t.projectId)).toBe(true);
  });

  it("refuses future dates, Aadhaar numbers, small tokens and other firms' leads", async () => {
    const lead = await newLead("Rupal Vyas");
    expect(await err(call("eoi.create", agent, eoi(lead, { paidOn: "2099-01-01" })))).toBe(
      "validation",
    );
    expect(
      await err(call("eoi.create", agent, eoi(lead, { notes: "Aadhaar 2345 6789 0123" }))),
    ).toBe("validation");
    expect(await err(call("eoi.create", agent, eoi(lead, { token: "999" })))).toBe("validation");
    expect(await err(call("eoi.create", owner, eoi(other.leadId)))).toBe("not_found");
  });

  it("edits an active EOI", async () => {
    await call("eoi.update", agent, {
      eoiId: secondEoi,
      token: "2.5 L",
      paidOn: today,
      mode: "upi",
      reference: "UTR 88123",
      bhk: [3, 4],
      towerId: t.towerId,
      floorBand: "any",
      budgetMax: "",
      notes: "",
    });
    const r = (await board()).rows.find((x) => x.id === secondEoi)!;
    expect(r.tokenPaise).toBe(2_50_000_00n);
    expect(r.bhk).toEqual([3, 4]);
    expect(r.towerName).toBeTruthy();
    expect(r.budgetMaxPaise).toBeNull();
    expect(await audits("eoi.update")).toBe(1);
  });

  it("closing the window stops new EOIs", async () => {
    await call("eoi.settings", owner, {
      projectId: t.projectId,
      open: false,
      token: "2 L",
      launchOn: "2027-02-15",
    });
    const lead = await newLead("Mitesh Rana");
    expect(await err(call("eoi.create", agent, eoi(lead)))).toBe("validation");
  });
});

describe("launch day", () => {
  it("allots in queue order unless out of turn is ticked", async () => {
    const u1 = await freeUnit("EOI-1101", 11, 3);
    const b = await board();
    expect(b.kpis.active).toBe(3);
    expect(b.units.some((u) => u.id === u1)).toBe(true);
    expect(b.can).toEqual({ record: true, allot: true, settings: true });
    // #002 has #001 (the fixture's) ahead of it.
    expect(
      await err(
        call("eoi.convert", owner, {
          eoiId: secondEoi,
          unitId: u1,
          bookedOn: today,
          agreementValue: "90 L",
        }),
      ),
    ).toBe("validation");
    // Agents can't allot or refund.
    expect(
      await err(
        call("eoi.convert", agent, {
          eoiId: secondEoi,
          unitId: u1,
          bookedOn: today,
          agreementValue: "90 L",
          outOfTurn: true,
        }),
      ),
    ).toBe("forbidden");
    const r = await call<{ bookingId: string }>("eoi.convert", owner, {
      eoiId: secondEoi,
      unitId: u1,
      bookedOn: today,
      agreementValue: "90 L",
      outOfTurn: true,
    });
    const [bk] = await rows("SELECT stage, lead_id, notes FROM bookings WHERE id = $1", [
      r.bookingId,
    ]);
    expect(bk).toMatchObject({ stage: "booked", lead_id: second, notes: "From EOI #002" });
    const [pay] = await rows(
      "SELECT amount_paise, received_paise, mode FROM booking_payments WHERE booking_id = $1",
      [r.bookingId],
    );
    expect(pay).toMatchObject({
      amount_paise: "25000000",
      received_paise: "25000000",
      mode: "upi",
    });
    const [u] = await rows("SELECT status FROM units WHERE id = $1", [u1]);
    expect(u!.status).toBe("booked");
    const row = (await board()).rows.find((x) => x.id === secondEoi)!;
    expect(row.status).toBe("converted");
    expect(row.unitNumber).toBe("EOI-1101");
    const [a] = await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'eoi.convert'",
      [t.tenantId],
    );
    expect(a!.after).toMatchObject({ outOfTurn: true, skippedAhead: 1 });
    // Closed EOIs can't be allotted again.
    const u2 = await freeUnit("EOI-1102", 11, 3);
    expect(
      await err(
        call("eoi.convert", owner, {
          eoiId: secondEoi,
          unitId: u2,
          bookedOn: today,
          agreementValue: "90 L",
          outOfTurn: true,
        }),
      ),
    ).toBe("validation");
    // A flat from another project is refused.
    expect(
      await err(
        call("eoi.convert", owner, {
          eoiId: thirdEoi,
          unitId: other.unitId,
          bookedOn: today,
          agreementValue: "90 L",
          outOfTurn: true,
        }),
      ),
    ).toBe("validation");
  });

  it("refunds part or all of the token, never more", async () => {
    expect(
      await err(
        call("eoi.refund", owner, {
          eoiId: thirdEoi,
          refundedOn: today,
          amount: "5 L",
          reference: "",
        }),
      ),
    ).toBe("validation");
    await call("eoi.refund", owner, {
      eoiId: thirdEoi,
      refundedOn: today,
      amount: "",
      reference: "NEFT 7781",
    });
    const r = (await board()).rows.find((x) => x.id === thirdEoi)!;
    expect(r.status).toBe("refunded");
    expect(r.refundPaise).toBe(2_00_000_00n);
    const k = (await board()).kpis;
    expect(k).toMatchObject({ active: 1, converted: 1, refunded: 1 });
    expect(await audits("eoi.refund")).toBe(1);
    expect(await err(call("eoi.board", owner, { projectId: other.projectId }))).toBe("not_found");
  });
});

describe("erasure", () => {
  it("clears EOI notes", async () => {
    await call("eoi.settings", owner, {
      projectId: t.projectId,
      open: true,
      token: "",
      launchOn: "",
    });
    const lead = await newLead("Nayan Joshi");
    await call("eoi.create", agent, eoi(lead));
    const n = await withTenant({ tenantId: t.tenantId }, (tx) => eraseEoiNotes(tx, [lead]));
    expect(n).toBe(1);
    const [r] = await rows("SELECT notes FROM eois WHERE lead_id = $1", [lead]);
    expect(r!.notes).toBeNull();
  });
});
