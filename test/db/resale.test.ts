/**
 * M46 resale offers and deals: a buyer's offer from their lead (lead scope), the seller's counter,
 * accept and decline (owner.manage), the deal from an accepted offer (flat blocked, other offers
 * declined, lead won), title papers, agreement and registration (flat sold), cancelling (flat back
 * on the market), brokerage invoices per side with caps, masking of buyers outside lead scope,
 * erasure of notes, audit, and another firm's offers and deals not found.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { encryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import { contacts, leads, units } from "@/server/db/schema";
import { getInvoice } from "@/server/domain/bookings";
import { eraseResaleText } from "@/server/domain/resale";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import { resolvePermissions } from "@/server/policy";
import type {
  LeadOffersData,
  ResaleBoardData,
  ResaleDealData,
  UnitOffersData,
} from "@/server/queries/resale";
import { istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "resale-test" };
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
const L = 100_000_00n; // ₹1 lakh in paise

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let n = 0;

const audits = async (action: string) =>
  Number(
    (
      await rows(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2",
        [t.tenantId, action],
      )
    )[0]!.n,
  );

async function newLead(name: string, ownerId: string) {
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
        `+9198251${String(10000 + n)}`,
      ),
    });
    await tx.insert(leads).values({
      id,
      tenantId: t.tenantId,
      contactId,
      pipelineId: t.pipelineId,
      stageId: t.stageId,
      ownerId,
      createdBy: t.ownerUserId,
      source: "walk_in",
    });
  });
  return id;
}

async function newFlat(no: string, askingLakh: bigint) {
  const id = uuidv7();
  await withTenant({ tenantId: t.tenantId }, (tx) =>
    tx.insert(units).values({
      id,
      tenantId: t.tenantId,
      listingKind: "resale",
      unitNumber: no,
      bhk: 3,
      society: "Shivalik Residency",
      locality: "Bodakdev",
      pricePaise: askingLakh * L,
      ownerId: t.ownerContactId,
    }),
  );
  return id;
}

const unitStatus = async (id: string) =>
  (await rows("SELECT status FROM units WHERE id = $1", [id]))[0]!.status as string;

beforeAll(async () => {
  t = await buildTenant("Resale");
  other = await buildTenant("ResaleOther");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  // The fixture grants this agent lead.read.all; test with a plain sales agent's rights.
  agent = { ...agent, permissions: resolvePermissions("sales_agent", [], []) };
});

describe("an offer to a registered sale", () => {
  let flat: string;
  let ravi: string;
  let sonal: string;
  let raviOffer: string;
  let sonalOffer: string;
  let dealId: string;

  it("the buyer's agent makes offers; one live offer per buyer per flat", async () => {
    flat = await newFlat("B-402", 100n);
    ravi = await newLead("Ravi Mehta", t.agentUserId);
    sonal = await newLead("Sonal Desai", t.channelPartnerUserId);
    raviOffer = (
      await call<{ id: string }>("resale.offer.make", agent, {
        unitId: flat,
        leadId: ravi,
        amount: "92 L",
        note: "Can pay 30% in a month",
      })
    ).id;
    expect(
      await err(call("resale.offer.make", agent, { unitId: flat, leadId: ravi, amount: "93 L" })),
    ).toBe("validation");
    // The agent can't offer for a lead outside their scope.
    expect(
      await err(call("resale.offer.make", agent, { unitId: flat, leadId: sonal, amount: "90 L" })),
    ).toBe("not_found");
    expect(
      await err(
        call("resale.offer.make", owner, {
          unitId: flat,
          leadId: sonal,
          amount: "90 L",
          note: "Aadhaar 2345 6789 0123",
        }),
      ),
    ).toBe("validation");
    sonalOffer = (
      await call<{ id: string }>("resale.offer.make", owner, {
        unitId: flat,
        leadId: sonal,
        amount: "90 L",
      })
    ).id;
    expect(await audits("resale.offer.create")).toBe(2);
    // A project (primary) unit or another firm's flat is not found.
    expect(
      await err(
        call("resale.offer.make", owner, { unitId: t.unitId, leadId: ravi, amount: "1 Cr" }),
      ),
    ).toBe("not_found");
    expect(
      await err(
        call("resale.offer.make", owner, {
          unitId: other.resaleUnitId,
          leadId: ravi,
          amount: "1 Cr",
        }),
      ),
    ).toBe("not_found");
  });

  it("the seller side sees every offer; buyers outside the viewer's lead scope are masked", async () => {
    const asAgent = await call<UnitOffersData>("resale.unit", agent, { unitId: flat });
    expect(asAgent.offers).toHaveLength(2);
    const mine = asAgent.offers.find((o) => o.id === raviOffer)!;
    const theirs = asAgent.offers.find((o) => o.id === sonalOffer)!;
    expect(mine.buyerName).toBe("Ravi Mehta");
    expect(theirs.buyerName).toBeNull();
    expect(theirs.note).toBeNull();
    const asOwner = await call<UnitOffersData>("resale.unit", owner, { unitId: flat });
    expect(asOwner.offers.find((o) => o.id === sonalOffer)!.buyerName).toBe("Sonal Desai");
    expect(await err(call("resale.unit", owner, { unitId: other.resaleUnitId }))).toBe("not_found");
  });

  it("counters must be higher; the buyer takes the counter", async () => {
    expect(
      await err(
        call("resale.offer.respond", owner, {
          offerId: raviOffer,
          answer: "counter",
          counter: "91 L",
        }),
      ),
    ).toBe("validation");
    await call("resale.offer.respond", owner, {
      offerId: raviOffer,
      answer: "counter",
      counter: "96 L",
    });
    const lo = await call<LeadOffersData>("resale.lead", agent, { leadId: ravi });
    const o = lo.offers.find((x) => x.id === raviOffer)!;
    expect(o.status).toBe("countered");
    expect(o.counterPaise).toBe(96n * L);
    expect(lo.flats.some((f) => f.id === flat)).toBe(true);
    await call("resale.offer.takeCounter", agent, { offerId: raviOffer });
    const after = (await call<UnitOffersData>("resale.unit", owner, { unitId: flat })).offers;
    expect(after.find((x) => x.id === raviOffer)!.status).toBe("accepted");
    expect(after.find((x) => x.id === raviOffer)!.amountPaise).toBe(96n * L);
    expect(await audits("resale.offer.counter")).toBe(1);
    expect(await audits("resale.offer.take_counter")).toBe(1);
    // Another firm's offer is not found.
    expect(
      await err(
        call("resale.offer.respond", owner, { offerId: other.resaleOfferId, answer: "decline" }),
      ),
    ).toBe("not_found");
  });

  it("starting the deal blocks the flat, declines other offers and wins the lead", async () => {
    expect(
      await err(
        call("resale.deal.start", owner, {
          offerId: raviOffer,
          token: "97 L",
          tokenOn: today,
        }),
      ),
    ).toBe("validation");
    const r = await call<{ id: string; declined: number }>("resale.deal.start", owner, {
      offerId: raviOffer,
      token: "2 L",
      tokenOn: today,
      brokerageSeller: "96,000",
      brokerageBuyer: "96,000",
      notes: "Seller's loan with HDFC to close before agreement",
    });
    dealId = r.id;
    expect(r.declined).toBe(1);
    expect(await unitStatus(flat)).toBe("blocked");
    const sonalStatus = (
      await rows("SELECT status FROM resale_offers WHERE id = $1", [sonalOffer])
    )[0]!.status;
    expect(sonalStatus).toBe("declined");
    const lead = (await rows("SELECT closed_at FROM leads WHERE id = $1", [ravi]))[0]!;
    expect(lead.closed_at).not.toBeNull();
    const acts = await rows(
      "SELECT data->>'event' AS e FROM activities WHERE lead_id = $1 AND kind = 'resale' ORDER BY created_at",
      [ravi],
    );
    expect(acts.map((a) => a.e)).toEqual(["offer_made", "countered", "accepted", "deal_started"]);
    // The flat is off the market: no new offers.
    const third = await newLead("Hetal Shah", t.ownerUserId);
    expect(
      await err(call("resale.offer.make", owner, { unitId: flat, leadId: third, amount: "1 Cr" })),
    ).toBe("validation");
    const board = await call<ResaleBoardData>("resale.board", owner, {});
    expect(board.deals.some((d) => d.id === dealId)).toBe(true);
    expect(board.kpis.running).toBeGreaterThanOrEqual(1);
  });

  it("title papers, agreement and registration; the flat is sold", async () => {
    await call("resale.deal.paper", owner, { dealId, paper: "index_ii", doneOn: today });
    await call("resale.deal.paper", owner, { dealId, paper: "society_noc", doneOn: today });
    await call("resale.deal.paper", owner, { dealId, paper: "society_noc", doneOn: null });
    let v = await call<ResaleDealData>("resale.deal", owner, { id: dealId });
    expect(Object.keys(v.deal.papers)).toEqual(["index_ii"]);
    expect(v.deal.buyerName).toBe("Ravi Mehta");
    expect(v.deal.sellerName).toContain("Landlord");
    await call("resale.deal.advance", owner, { dealId, on: today });
    v = await call<ResaleDealData>("resale.deal", owner, { id: dealId });
    expect(v.deal.status).toBe("agreement");
    expect(v.deal.agreementOn).toBe(today);
    await call("resale.deal.advance", owner, { dealId, on: today });
    expect(await unitStatus(flat)).toBe("sold");
    expect(await err(call("resale.deal.advance", owner, { dealId, on: today }))).toBe("validation");
    expect(await err(call("resale.deal.cancel", owner, { dealId, reason: "Changed mind" }))).toBe(
      "validation",
    );
    expect(await audits("resale.deal.advance")).toBe(2);
    expect(await err(call("resale.deal", owner, { id: other.resaleDealId }))).toBe("not_found");
  });

  it("brokerage is invoiced per side, up to what was agreed", async () => {
    const { id } = await call<{ id: string }>("invoices.createForDeal", owner, {
      dealId,
      side: "seller",
    });
    const inv = await withTenant(owner, (tx) => getInvoice(tx, owner, id));
    expect(inv.billedName).toContain("Landlord");
    expect(inv.resaleSide).toBe("seller");
    expect(inv.taxablePaise).toBe(96_000_00n);
    expect(await err(call("invoices.createForDeal", owner, { dealId, side: "seller" }))).toBe(
      "validation",
    );
    const buyer = await call<{ id: string }>("invoices.createForDeal", owner, {
      dealId,
      side: "buyer",
    });
    expect((await withTenant(owner, (tx) => getInvoice(tx, owner, buyer.id))).billedName).toBe(
      "Ravi Mehta",
    );
    // Brokerage can't go below what is already invoiced.
    expect(
      await err(
        call("resale.deal.update", owner, {
          dealId,
          price: "96 L",
          token: "2 L",
          tokenOn: today,
          agreementOn: today,
          registrationOn: today,
          brokerageSeller: "50,000",
          brokerageBuyer: "96,000",
        }),
      ),
    ).toBe("validation");
    // A draft can't bill more than is left.
    expect(
      await err(
        call("invoices.saveDraft", owner, {
          invoiceId: id,
          billedName: "Seller",
          billedStateCode: "24",
          placeOfSupply: "24",
          gstBps: 1800,
          sac: "997222",
          lines: [{ description: "Brokerage", amount: "2,00,000" }],
        }),
      ),
    ).toBe("validation");
    const v = await call<ResaleDealData>("resale.deal", owner, { id: dealId });
    expect(v.invoices).toHaveLength(2);
    expect(v.leftPaise).toEqual({ seller: 0n, buyer: 0n });
    expect(
      await err(
        call("invoices.createForDeal", owner, { dealId: other.resaleDealId, side: "buyer" }),
      ),
    ).toBe("not_found");
  });
});

describe("cancelling and withdrawing", () => {
  it("a cancelled deal puts the flat back on the market; withdrawn offers close", async () => {
    const flat = await newFlat("C-101", 80n);
    const buyer = await newLead("Mansi Parikh", t.ownerUserId);
    const { id: offerId } = await call<{ id: string }>("resale.offer.make", owner, {
      unitId: flat,
      leadId: buyer,
      amount: "78 L",
    });
    await call("resale.offer.respond", owner, { offerId, answer: "accept" });
    const { id: dealId } = await call<{ id: string }>("resale.deal.start", owner, {
      offerId,
      tokenOn: today,
    });
    expect(await err(call("resale.offer.withdraw", owner, { offerId }))).toBe("validation");
    expect(await err(call("resale.deal.cancel", owner, { dealId, reason: "x" }))).toBe(
      "validation",
    );
    await call("resale.deal.cancel", owner, { dealId, reason: "Loan not sanctioned" });
    expect(await unitStatus(flat)).toBe("available");
    // A new offer on the same flat, then withdrawn.
    const again = await newLead("Jay Vora", t.ownerUserId);
    const { id: o2 } = await call<{ id: string }>("resale.offer.make", owner, {
      unitId: flat,
      leadId: again,
      amount: "76 L",
    });
    await call("resale.offer.withdraw", owner, { offerId: o2 });
    expect(await err(call("resale.offer.respond", owner, { offerId: o2, answer: "accept" }))).toBe(
      "validation",
    );
    expect(await audits("resale.deal.cancel")).toBe(1);
    expect(await audits("resale.offer.withdraw")).toBe(1);
  });

  it("a telecaller can't answer for the seller", async () => {
    const tele: TenantContext = {
      ...owner,
      role: "telecaller",
      permissions: resolvePermissions("telecaller", [], []),
    };
    expect(
      await err(
        call("resale.offer.respond", tele, { offerId: t.resaleOfferId, answer: "decline" }),
      ),
    ).toBe("forbidden");
  });

  it("erasure clears notes on offers and deals", async () => {
    const n = await withTenant(owner, (tx) => eraseResaleText(tx, [t.leadId], null));
    expect(n).toBeGreaterThanOrEqual(2);
    const left = await rows(
      "SELECT count(*)::int AS n FROM resale_offers WHERE lead_id = $1 AND note IS NOT NULL",
      [t.leadId],
    );
    expect(left[0]!.n).toBe(0);
    const deals = await rows("SELECT notes FROM resale_deals WHERE id = $1", [t.resaleDealId]);
    expect(deals[0]!.notes).toBeNull();
  });

  it("retention removes old closed offers and deals, but keeps invoiced ones", async () => {
    await rows(
      "UPDATE resale_offers SET decided_on = '2015-01-31', offered_on = '2015-01-01' WHERE tenant_id = $1 AND status IN ('declined', 'withdrawn')",
      [t.tenantId],
    );
    await rows(
      "UPDATE resale_deals SET cancelled_on = '2015-01-31', registration_on = '2015-01-31', token_on = '2015-01-01' WHERE tenant_id = $1 AND status IN ('cancelled', 'registered')",
      [t.tenantId],
    );
    await runRetentionSweep(t.tenantId);
    const offers = await rows(
      "SELECT count(*)::int AS n FROM resale_offers WHERE tenant_id = $1 AND status IN ('declined', 'withdrawn')",
      [t.tenantId],
    );
    expect(offers[0]!.n).toBe(0);
    // The registered deal has invoices and stays; the cancelled one goes.
    const deals = await rows(
      "SELECT status FROM resale_deals WHERE tenant_id = $1 AND status IN ('cancelled', 'registered')",
      [t.tenantId],
    );
    expect(deals.map((d) => d.status)).toEqual(["registered"]);
    // Live offers and the running deal stay.
    expect(await rows("SELECT id FROM resale_deals WHERE id = $1", [t.resaleDealId])).toHaveLength(
      1,
    );
  });
});
