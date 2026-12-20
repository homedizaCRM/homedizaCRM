/**
 * M11 leases: signing marks the home rented and the tenant's lead won; one active lease per home;
 * renewal and move-out; nudges before and after the end; who may see the tenant; retention, access
 * and erasure.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/data-requests/[id]/report/route";
import type { TenantContext } from "@/server/context";
import { leaseNudges } from "@/server/domain/leases";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import { resolvePermissions, type Role } from "@/server/policy";
import { istDateKey } from "@/lib/format";
import { escalatedRent, leaseEnd } from "@/lib/leases";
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
const row = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows[0] as Record<string, unknown>);
const rows = (sql: string, args: unknown[]) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);
const exec = (sql: string, args: unknown[]) => asAdmin((c) => c.query(sql, args));
const as = (base: TenantContext, role: Role, userId = base.userId): TenantContext => ({
  ...base,
  userId,
  role,
  permissions: resolvePermissions(role, [], []),
  teamIds: [],
});
const audits = async (action: string, entityId: string) =>
  (
    await row(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2 AND entity_id = $3",
      [t.tenantId, action, entityId],
    )
  ).n;

type LeaseList = {
  leases: { id: string; status: string; tenantName: string | null; leadId: string | null }[];
  summary: { active: number; rentPaise: bigint; brokeragePaise: bigint };
};

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let ownerId: string;
let unitId: string;
let leadId: string;
let leaseId: string;

beforeAll(async () => {
  t = await buildTenant("Leases");
  owner = t.ownerCtx;
  agent = as(owner, "sales_agent", t.agentUserId);
  ownerId = (
    await call<{ ownerId: string }>("owners.create", agent, {
      name: "Rameshbhai Landlord",
      phone: "98250 52001",
      consent: { source: "call", confirmed: true },
    })
  ).ownerId;
  unitId = (
    await call<{ id: string }>("listings.save", agent, {
      ownerId,
      unit: {
        listingKind: "rental",
        unitNumber: "F-901",
        propertyType: "apartment",
        society: "Riverview",
        locality: "Ambli",
        bhk: "3",
        rent: "45k",
        deposit: "1.5 L",
      },
    })
  ).id;
  leadId = (
    await call<{ leadId: string }>("leads.create", agent, {
      contact: { name: "Neha Tenant", phone: "98250 52002" },
      lead: { purpose: "rent", budgetMax: "50k", bhk: [3], localities: ["Ambli"] },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    })
  ).leadId;
});

describe("lease dates", () => {
  it("ends the day before the same date months later, clamped to month end", () => {
    expect(leaseEnd("2027-01-01", 11)).toBe("2027-11-30");
    expect(leaseEnd("2027-01-31", 1)).toBe("2027-02-27");
    expect(leaseEnd("2027-03-15", 12)).toBe("2028-03-14");
    expect(escalatedRent(45_000_00n, 500)).toBe(47_250_00n);
  });
});

describe("signing a lease", () => {
  it("marks the home rented and the tenant's lead won, audited", async () => {
    const r = await call<{ id: string; endOn: string }>("leases.create", agent, {
      unitId,
      leadId,
      startOn: "2027-01-01",
      months: 11,
      lockInMonths: 6,
      noticeMonths: 1,
      rent: "45k",
      deposit: "1.5 L",
      escalationPct: 5,
      brokerageOwner: "22500",
      brokerageTenant: "22500",
      notes: "Keys handed over at the society office",
    });
    leaseId = r.id;
    expect(r.endOn).toBe("2027-11-30");
    expect((await row("SELECT status FROM units WHERE id = $1", [unitId])).status).toBe("rented");
    const l = await row(
      "SELECT s.category, l.closed_at FROM leads l JOIN pipeline_stages s ON s.id = l.stage_id WHERE l.id = $1",
      [leadId],
    );
    expect(l.category).toBe("won");
    expect(l.closed_at).not.toBeNull();
    expect(
      await row("SELECT data FROM activities WHERE lead_id = $1 AND kind = 'lease'", [leadId]),
    ).toBeDefined();
    expect(await audits("lease.create", leaseId)).toBe(1);
    expect(await audits("unit.status", unitId)).toBe(1);
  });

  it("allows one active lease per home", async () => {
    const other = (
      await call<{ leadId: string }>("leads.create", agent, {
        contact: { name: "Second Tenant", phone: "98250 52003" },
        lead: { purpose: "rent" },
        consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
      })
    ).leadId;
    expect(
      await err(
        call("leases.create", agent, {
          unitId,
          leadId: other,
          startOn: "2027-02-01",
          months: 11,
          rent: "40000",
        }),
      ),
    ).toBe("validation");
  });

  it("refuses a lead outside the user's scope, and users who can't manage listings", async () => {
    const theirs = (
      await call<{ leadId: string }>("leads.create", owner, {
        contact: { name: "Owner's Lead", phone: "98250 52004" },
        lead: { purpose: "rent", ownerId: t.ownerUserId },
        consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
      })
    ).leadId;
    const spare = (
      await call<{ id: string }>("listings.save", agent, {
        ownerId,
        unit: {
          listingKind: "rental",
          unitNumber: "F-902",
          propertyType: "apartment",
          locality: "Ambli",
          rent: "30000",
        },
      })
    ).id;
    const input = { unitId: spare, leadId: theirs, startOn: "2027-01-01", months: 11, rent: "1" };
    expect(await err(call("leases.create", agent, input))).toBe("not_found");
    expect(await err(call("leases.create", as(owner, "telecaller", t.agentUserId), input))).toBe(
      "forbidden",
    );
    expect(await err(call("leases.create", as(owner, "accounts"), input))).toBe("forbidden");
    // A home for sale can't be leased.
    expect(await err(call("leases.create", agent, { ...input, unitId: t.unitId, leadId }))).toBe(
      "not_found",
    );
  });

  it("keeps the home's status with the lease", async () => {
    expect(await err(call("listings.setStatus", agent, { unitId, status: "available" }))).toBe(
      "validation",
    );
  });
});

describe("seeing leases", () => {
  it("lists active leases with rent and brokerage; the tenant shows only in lead scope", async () => {
    const mine = await call<LeaseList>("leases.list", agent, { view: "active" });
    const l = mine.leases.find((x) => x.id === leaseId)!;
    expect(l.tenantName).toBe("Neha Tenant");
    expect(mine.summary.active).toBeGreaterThanOrEqual(1);
    // Another agent (own scope) sees the lease but not who the tenant is.
    const other = as(owner, "sales_agent", t.ownerUserId);
    const theirs = await call<LeaseList>(
      "leases.list",
      { ...other, userId: t.ownerUserId },
      {
        view: "active",
      },
    );
    const hidden = theirs.leases.find((x) => x.id === leaseId);
    expect(hidden?.tenantName ?? null).toBeNull();
    expect(hidden?.leadId ?? null).toBeNull();
    expect(await err(call("leases.list", as(owner, "channel_partner"), {}))).toBe("forbidden");
  });

  it("shows the lease on the owner's page", async () => {
    const d = await call<{ listings: { id: string; lease: { id: string } | null }[] }>(
      "owners.get",
      agent,
      { ownerId },
    );
    expect(d.listings.find((u) => u.id === unitId)?.lease?.id).toBe(leaseId);
  });
});

describe("nudges", () => {
  const nudges = async (kind: string) =>
    (
      await rows(
        "SELECT user_id FROM notifications WHERE tenant_id = $1 AND kind = $2 AND data->>'leaseId' = $3",
        [t.tenantId, kind, leaseId],
      )
    ).map((r) => r.user_id);

  it("nudges the agent once, 60 days before the end", async () => {
    await leaseNudges(t.tenantId, new Date("2027-08-01T06:00:00Z"));
    expect(await nudges("lease_renewal")).toEqual([]);
    await leaseNudges(t.tenantId, new Date("2027-10-15T06:00:00Z"));
    await leaseNudges(t.tenantId, new Date("2027-10-16T06:00:00Z"));
    expect(await nudges("lease_renewal")).toEqual([t.agentUserId]);
  });

  it("nudges once more when the term is over and nobody acted", async () => {
    await leaseNudges(t.tenantId, new Date("2027-12-02T06:00:00Z"));
    await leaseNudges(t.tenantId, new Date("2027-12-03T06:00:00Z"));
    expect(await nudges("lease_ended")).toEqual([t.agentUserId]);
  });
});

describe("renewing and ending", () => {
  let renewedId: string;

  it("renews: the old lease is closed and the next term starts the next day", async () => {
    const r = await call<{ id: string; endOn: string }>("leases.renew", agent, {
      leaseId,
      months: 11,
      rent: "47250",
      escalationPct: 5,
      brokerageOwner: "10000",
    });
    renewedId = r.id;
    expect(r.endOn).toBe("2028-10-31");
    const old = await row("SELECT status, ended_on FROM leases WHERE id = $1", [leaseId]);
    expect(old.status).toBe("renewed");
    const next = await row(
      "SELECT start_on::text, rent_paise, deposit_paise, renewed_from_id FROM leases WHERE id = $1",
      [renewedId],
    );
    expect(next.start_on).toBe("2027-12-01");
    expect(next.rent_paise).toBe(String(47_250_00n));
    expect(next.deposit_paise).toBe(String(1_50_000_00n));
    expect(next.renewed_from_id).toBe(leaseId);
    expect((await row("SELECT status FROM units WHERE id = $1", [unitId])).status).toBe("rented");
    expect(await audits("lease.renew", renewedId)).toBe(1);
    expect(await err(call("leases.renew", agent, { leaseId, months: 11, rent: "1" }))).toBe(
      "validation",
    );
  });

  it("ends: the home is back on the market", async () => {
    expect(
      await err(
        call("leases.end", agent, { leaseId: renewedId, outcome: "ended", endedOn: "2027-01-01" }),
      ),
    ).toBe("validation");
    await call("leases.end", agent, {
      leaseId: renewedId,
      outcome: "ended",
      endedOn: "2028-06-30",
      reason: "Transferred to Pune",
    });
    const l = await row("SELECT status, ended_on::text FROM leases WHERE id = $1", [renewedId]);
    expect(l).toEqual({ status: "ended", ended_on: "2028-06-30" });
    expect((await row("SELECT status FROM units WHERE id = $1", [unitId])).status).toBe(
      "available",
    );
    expect(await audits("lease.end", renewedId)).toBe(1);
    const past = await call<LeaseList>("leases.list", agent, { view: "past" });
    expect(past.leases.map((x) => x.id)).toEqual(expect.arrayContaining([leaseId, renewedId]));
  });

  it("keeps homes with a lease on record", async () => {
    expect(await err(call("units.delete", owner, { unitId }))).not.toBeNull();
    expect(await row("SELECT id FROM units WHERE id = $1", [unitId])).toBeDefined();
  });
});

describe("privacy", () => {
  it("an access request about the tenant lists their lease", async () => {
    const { id } = await call<{ id: string }>("dataRequests.create", owner, {
      kind: "access",
      channel: "email",
      receivedOn: istDateKey(new Date()),
      phone: "98250 52002",
    });
    const data = (await call("dataRequests.report", owner, { id })) as {
      leases: { role: string; rentRupees: number }[];
    };
    expect(data.leases).toEqual(
      expect.arrayContaining([expect.objectContaining({ role: "tenant", rentRupees: 45000 })]),
    );
  });

  it("erasure clears lease notes and keeps the lease figures", async () => {
    const { id } = await call<{ id: string }>("dataRequests.create", owner, {
      kind: "erasure",
      channel: "email",
      receivedOn: istDateKey(new Date()),
      phone: "98250 52002",
    });
    await call("dataRequests.erase", owner, { id, confirm: "ERASE" });
    const l = await row("SELECT notes, rent_paise FROM leases WHERE id = $1", [leaseId]);
    expect(l.notes).toBeNull();
    expect(l.rent_paise).toBe(String(45_000_00n));
  });

  it("retention removes leases over for longer than the firm keeps records", async () => {
    await exec(
      "UPDATE leases SET ended_on = '2015-01-31', end_on = '2015-01-31', start_on = '2014-03-01' WHERE unit_id = $1",
      [unitId],
    );
    await runRetentionSweep(t.tenantId);
    expect(await rows("SELECT id FROM leases WHERE unit_id = $1", [unitId])).toEqual([]);
    // The fixture's active lease stays.
    expect(await row("SELECT id FROM leases WHERE id = $1", [t.leaseId])).toBeDefined();
  });
});
