/**
 * M11 owners and rental listings: owners are encrypted contacts with consent, visible only with
 * owner.read; listings carry rent, deposit and furnishing; duplicates never reveal someone else's
 * buyer; retention keeps owners while they have a listing.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import "@/app/api/data-requests/[id]/report/route";
import type { TenantContext } from "@/server/context";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import { resolvePermissions, type Role } from "@/server/policy";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";
import { istDateKey } from "@/lib/format";
import { openSharePage } from "@/server/domain/matching";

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
const exec = (sql: string, args: unknown[]) => asAdmin((c) => c.query(sql, args));
const as = (base: TenantContext, role: Role): TenantContext => ({
  ...base,
  role,
  permissions: resolvePermissions(role, [], []),
  teamIds: [],
});

type Created = { status: string; ownerId: string };
type Detail = {
  owner: { name: string; phone: { display: string; masked: boolean; tel: string | null } | null };
  listings: {
    id: string;
    listingKind: string;
    status: string;
    rentPaise: bigint | null;
    depositPaise: bigint | null;
    furnishing: string | null;
  }[];
  can: { manage: boolean };
};

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let telecaller: TenantContext;
let partner: TenantContext;
let ownerId: string;

beforeAll(async () => {
  t = await buildTenant("Owners");
  owner = t.ownerCtx;
  agent = as({ ...owner, userId: t.agentUserId }, "sales_agent");
  telecaller = as({ ...owner, userId: t.agentUserId }, "telecaller");
  partner = as({ ...owner, userId: t.agentUserId }, "channel_partner");
});

describe("owners", () => {
  it("an agent adds an owner: encrypted, consent recorded, audited", async () => {
    const r = await call<Created>("owners.create", agent, {
      name: "Kokila Raval",
      phone: "98250 41001",
      city: "Ahmedabad",
      consent: { source: "call", confirmed: true },
    });
    expect(r.status).toBe("created");
    ownerId = r.ownerId;
    const c = await row("SELECT * FROM contacts WHERE id = $1", [ownerId]);
    expect(c.owner_since).not.toBeNull();
    expect(String(c.phone_enc)).not.toContain("9825041001");
    expect(
      (await row("SELECT count(*)::int AS n FROM consents WHERE contact_id = $1", [ownerId])).n,
    ).toBe(1);
    const a = await row(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'owner.create' AND entity_id = $2",
      [t.tenantId, ownerId],
    );
    expect(JSON.stringify(a.after)).not.toContain("9825041001");
  });

  it("refuses an owner without consent", async () => {
    expect(
      await err(
        call("owners.create", agent, {
          name: "No Consent",
          phone: "98250 41002",
          consent: { source: "call", confirmed: false },
        }),
      ),
    ).toBe("validation");
  });

  it("returns the existing owner for the same number", async () => {
    const r = await call<Created>("owners.create", agent, {
      name: "Kokila R",
      phone: "+919825041001",
      consent: { source: "call", confirmed: true },
    });
    expect(r).toEqual({ status: "duplicate", ownerId });
  });

  it("never links a buyer the user cannot see; links one they can", async () => {
    // A buyer on the owner's own lead: a plain agent (own scope) can't see it.
    const lead = await call<{ leadId: string; contactId: string }>("leads.create", owner, {
      contact: { name: "Bhavik Landlord-Buyer", phone: "98250 41009" },
      lead: { ownerId: t.ownerUserId },
      consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
    });
    let message = "";
    try {
      await call("owners.create", agent, {
        name: "Someone",
        phone: "98250 41009",
        consent: { source: "call", confirmed: true },
      });
    } catch (e) {
      message = JSON.stringify({
        m: (e as Error).message,
        f: (e as { fieldErrors?: unknown }).fieldErrors,
      });
      expect((e as { code?: string }).code).toBe("validation");
    }
    expect(message).not.toBe("");
    expect(message).not.toContain("Bhavik");
    // The firm owner sees every lead: the same person becomes an owner, still one contact.
    const linked = await call<Created>("owners.create", owner, {
      name: "Bhavik Landlord-Buyer",
      phone: "98250 41009",
      consent: { source: "walk_in", confirmed: true },
    });
    expect(linked).toEqual({ status: "linked", ownerId: lead.contactId });
    expect(
      (
        await row("SELECT count(*)::int AS n FROM contacts WHERE tenant_id = $1 AND name = $2", [
          t.tenantId,
          "Bhavik Landlord-Buyer",
        ])
      ).n,
    ).toBe(1);
  });

  it("owner.read is needed to see owners; channel partners can't", async () => {
    expect(await err(call("owners.list", partner, {}))).toBe("forbidden");
    expect(await err(call("owners.get", partner, { ownerId }))).toBe("forbidden");
    const list = await call<{ items: { id: string; phone: { masked: boolean } }[] }>(
      "owners.list",
      telecaller,
      {},
    );
    const me = list.items.find((i) => i.id === ownerId)!;
    // Telecallers see owners but numbers stay masked.
    expect(me.phone.masked).toBe(true);
    expect(JSON.stringify(list)).not.toContain("9825041001");
  });

  it("finds an owner by phone through the blind index", async () => {
    const list = await call<{ items: { id: string }[] }>("owners.list", agent, {
      q: "98250 41001",
    });
    expect(list.items.map((i) => i.id)).toEqual([ownerId]);
  });
});

describe("rental listings", () => {
  let unitId: string;

  it("an agent lists a rental home with rent, deposit and furnishing", async () => {
    expect(
      await err(
        call("listings.save", agent, {
          ownerId,
          unit: {
            listingKind: "rental",
            unitNumber: "D-301",
            propertyType: "apartment",
            locality: "Vastrapur",
          },
        }),
      ),
    ).toBe("validation");
    const r = await call<{ id: string }>("listings.save", agent, {
      ownerId,
      unit: {
        listingKind: "rental",
        unitNumber: "D-301",
        propertyType: "apartment",
        society: "Sky Villa",
        locality: "Vastrapur",
        bhk: "2",
        rent: "28k",
        deposit: "1 L",
        maintenance: "2000",
        furnishing: "semi_furnished",
        availableFrom: "2027-01-01",
        price: "90 L",
      },
    });
    unitId = r.id;
    const d = await call<Detail>("owners.get", agent, { ownerId });
    const u = d.listings.find((x) => x.id === unitId)!;
    expect(u.rentPaise).toBe(28_000_00n);
    expect(u.depositPaise).toBe(1_00_000_00n);
    expect(u.furnishing).toBe("semi_furnished");
    const db = await row("SELECT price_paise, owner_id FROM units WHERE id = $1", [unitId]);
    expect(db.price_paise).toBeNull();
    expect(db.owner_id).toBe(ownerId);
  });

  it("refuses project units and listings of another owner", async () => {
    expect(
      await err(
        call("listings.save", agent, {
          ownerId,
          unit: {
            listingKind: "primary",
            projectId: t.projectId,
            unitNumber: "X-1",
            propertyType: "apartment",
          },
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("listings.save", agent, {
          ownerId: t.ownerContactId,
          unitId,
          unit: {
            listingKind: "rental",
            unitNumber: "D-301",
            propertyType: "apartment",
            locality: "Vastrapur",
            rent: "1",
          },
        }),
      ),
    ).toBe("not_found");
  });

  it("telecallers (owner.read only) can't list homes", async () => {
    expect(
      await err(
        call("listings.save", telecaller, {
          ownerId,
          unit: {
            listingKind: "rental",
            unitNumber: "D-302",
            propertyType: "apartment",
            locality: "Vastrapur",
            rent: "20000",
          },
        }),
      ),
    ).toBe("forbidden");
  });

  it("marks a rental rented (not sold), audited", async () => {
    expect(await err(call("listings.setStatus", agent, { unitId, status: "sold" }))).toBe(
      "validation",
    );
    await call("listings.setStatus", agent, { unitId, status: "rented" });
    expect((await row("SELECT status FROM units WHERE id = $1", [unitId])).status).toBe("rented");
    const a = await row(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'unit.status' AND entity_id = $2",
      [t.tenantId, unitId],
    );
    expect(a.n).toBe(1);
  });

  it("shows rentals in the unit browser", async () => {
    const r = await call<{ units: { id: string; listingKind: string }[] }>(
      "inventory.units",
      agent,
      { kind: "rental" },
    );
    expect(r.units.map((u) => u.id)).toContain(unitId);
    expect(r.units.every((u) => u.listingKind === "rental")).toBe(true);
  });
});

describe("rent enquiries", () => {
  type Matches = {
    rental: boolean;
    units: { id: string; listingKind: string; rentPaise: bigint | null; score: number }[];
  };
  type ForUnit = {
    unit: { id: string; ownerId: string | null };
    leads: { id: string; budgetMaxPaise: bigint | null }[];
    can: { owners: boolean };
  };
  let rentalId: string;
  let resaleId: string;
  let rentLeadId: string;
  let buyLeadId: string;

  beforeAll(async () => {
    const save = async (unit: Record<string, unknown>) =>
      (await call<{ id: string }>("listings.save", agent, { ownerId, unit })).id;
    rentalId = await save({
      listingKind: "rental",
      unitNumber: "E-402",
      propertyType: "apartment",
      society: "Sky Villa",
      locality: "Satellite",
      bhk: "2",
      rent: "30000",
      deposit: "90000",
      furnishing: "furnished",
      availableFrom: istDateKey(new Date()),
    });
    resaleId = await save({
      listingKind: "resale",
      unitNumber: "E-403",
      propertyType: "apartment",
      society: "Sky Villa",
      locality: "Satellite",
      bhk: "2",
      price: "32000",
    });
    const lead = async (name: string, phone: string, purpose: string) =>
      (
        await call<{ leadId: string }>("leads.create", agent, {
          contact: { name, phone },
          lead: {
            purpose,
            budgetMin: "25k",
            budgetMax: "35k",
            bhk: [2],
            localities: ["Satellite"],
          },
          consent: { source: "walk_in", purposes: ["servicing"], confirmed: true },
        })
      ).leadId;
    rentLeadId = await lead("Rent Seeker", "98250 41101", "rent");
    buyLeadId = await lead("Tiny Budget Buyer", "98250 41102", "buy");
  });

  it("a rent enquiry is matched to rental homes on monthly rent", async () => {
    const m = await call<Matches>("matches.forLead", agent, { leadId: rentLeadId });
    expect(m.rental).toBe(true);
    const hit = m.units.find((u) => u.id === rentalId);
    expect(hit?.rentPaise).toBe(30_000_00n);
    expect(hit!.score).toBeGreaterThanOrEqual(80);
    expect(m.units.every((u) => u.listingKind === "rental")).toBe(true);
  });

  it("a buyer never sees rentals, even at a rent-sized budget", async () => {
    const m = await call<Matches>("matches.forLead", agent, { leadId: buyLeadId });
    expect(m.rental).toBe(false);
    expect(m.units.map((u) => u.id)).not.toContain(rentalId);
    expect(m.units.map((u) => u.id)).toContain(resaleId);
  });

  it("a rental home lists tenants who fit, not buyers", async () => {
    const r = await call<ForUnit>("matches.forUnit", agent, { unitId: rentalId });
    const ids = r.leads.map((l) => l.id);
    expect(ids).toContain(rentLeadId);
    expect(ids).not.toContain(buyLeadId);
    expect(r.unit.ownerId).toBe(ownerId);
    expect(r.can.owners).toBe(true);
    const sale = await call<ForUnit>("matches.forUnit", agent, { unitId: resaleId });
    expect(sale.leads.map((l) => l.id)).not.toContain(rentLeadId);
    const asPartner = await call<ForUnit>("matches.forUnit", as(owner, "channel_partner"), {
      unitId: rentalId,
    }).catch(() => null);
    expect(asPartner?.can.owners ?? false).toBe(false);
  });

  it("a shared rental shows monthly rent, deposit and furnishing, and no sale price", async () => {
    const r = await call<{ url: string }>("shares.create", agent, {
      leadId: rentLeadId,
      unitIds: [rentalId],
      days: 7,
    });
    const page = await openSharePage(r.url.split("/s/")[1]!, {
      ip: "127.0.0.1",
      userAgent: "vitest",
      requestId: "owners-test",
    });
    const u = page!.units[0]!;
    expect(u.listingKind).toBe("rental");
    expect(u.rentPaise).toBe(30_000_00n);
    expect(u.depositPaise).toBe(90_000_00n);
    expect(u.furnishing).toBe("furnished");
    expect(u.pricePaise).toBeNull();
    expect(u.ready).toBe(true);
    expect(JSON.stringify(page, (_k, v) => (typeof v === "bigint" ? String(v) : v))).not.toMatch(
      /Kokila|98250/,
    );
  });
});

describe("privacy", () => {
  it("retention keeps owners with a listing and sweeps old owners with none", async () => {
    const bare = await call<Created>("owners.create", agent, {
      name: "Former Landlord",
      phone: "98250 41077",
      consent: { source: "call", confirmed: true },
    });
    await exec(
      "UPDATE contacts SET created_at = now() - interval '5 years', updated_at = now() - interval '5 years' WHERE id = ANY($1)",
      [[bare.ownerId, ownerId]],
    );
    await runRetentionSweep(t.tenantId);
    expect(await row("SELECT id FROM contacts WHERE id = $1", [ownerId])).toBeDefined();
    expect(await row("SELECT id FROM contacts WHERE id = $1", [bare.ownerId])).toBeUndefined();
  });

  it("an access request about an owner lists their homes", async () => {
    const { id } = await call<{ id: string }>("dataRequests.create", owner, {
      kind: "access",
      channel: "email",
      receivedOn: istDateKey(new Date()),
      phone: "98250 41001",
    });
    const data = (await call("dataRequests.report", owner, { id })) as {
      person: { name: string };
      listedHomes: { kind: string; rentRupees: number | null }[];
    };
    expect(data.person.name).toBe("Kokila Raval");
    expect(data.listedHomes).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "rental", rentRupees: 28000 })]),
    );
    expect(data.listedHomes).toHaveLength(3);
  });
});
