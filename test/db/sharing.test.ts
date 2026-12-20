/**
 * M18 shared live inventory: firm A shares one project through a secret link; anyone with it sees
 * the flats' status (and prices if allowed), never who holds them; firm B adds the link in its own
 * CRM, asks for a hold, and A approves it; forged or switched-off links show nothing; A's other
 * projects never show; everything is audited on both sides.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { openLivePage } from "@/server/domain/sharing";
import { registry } from "@/server/ops/registry";
import { resolvePermissions, type Role } from "@/server/policy";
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
const rows = (sql: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);
const as = (base: TenantContext, role: Role): TenantContext => ({
  ...base,
  role,
  permissions: resolvePermissions(role, [], []),
  teamIds: [],
});
const meta = { ip: null, userAgent: null, requestId: null };
const tokenOf = (url: string) => url.split("/live/")[1]!;

let a: TenantWorld;
let b: TenantWorld;
let unitId: string;
let otherProjectUnit: string;

beforeAll(async () => {
  [a, b] = await Promise.all([buildTenant("Sharer"), buildTenant("Partner")]);
  const [u] = await rows(
    `INSERT INTO units (id, tenant_id, project_id, tower_id, unit_number, floor, bhk, price_paise, status, hold_note)
     VALUES (gen_random_uuid(), $1, $2, $3, 'S-701', 7, 3, 9600000000, 'available', NULL) RETURNING id`,
    [a.tenantId, a.projectId, a.towerId],
  );
  unitId = String(u!.id);
  // A held flat in the shared project, held with a note that must never reach the partner.
  await rows(
    `INSERT INTO units (id, tenant_id, project_id, tower_id, unit_number, floor, status, hold_until, hold_by, hold_note)
     VALUES (gen_random_uuid(), $1, $2, $3, 'S-702', 7, 'hold', now() + interval '1 day', $4, 'Secret buyer Mr Joshi')`,
    [a.tenantId, a.projectId, a.towerId, a.ownerUserId],
  );
  // A second project of A that is never shared.
  const [p] = await rows(
    `INSERT INTO projects (id, tenant_id, name, locality) VALUES (gen_random_uuid(), $1, 'Hidden Greens', 'Bopal') RETURNING id`,
    [a.tenantId],
  );
  const [h] = await rows(
    `INSERT INTO units (id, tenant_id, project_id, unit_number) VALUES (gen_random_uuid(), $1, $2, 'H-101') RETURNING id`,
    [a.tenantId, p!.id],
  );
  otherProjectUnit = String(h!.id);
});

describe("the sharing firm", () => {
  it("makes a link, audited without the token, and only Owner and Admin may", async () => {
    expect(
      await err(
        call("inventoryShares.create", as(a.ownerCtx, "sales_manager"), {
          projectId: a.projectId,
          partnerName: "X",
        }),
      ),
    ).toBe("forbidden");
    const r = await call<{ id: string; url: string }>("inventoryShares.create", a.ownerCtx, {
      projectId: a.projectId,
      partnerName: "Shreeji Brokers",
      days: 30,
      showPrices: false,
    });
    expect(r.url).toMatch(new RegExp(`/live/${a.tenantId}\\.[\\w-]{32}$`));
    const [audit] = await rows(
      "SELECT action, after::text AS after FROM audit_events WHERE tenant_id = $1 AND entity_id = $2",
      [a.tenantId, r.id],
    );
    expect(audit!.action).toBe("inventory_share.create");
    expect(String(audit!.after)).not.toContain(tokenOf(r.url).split(".")[1]);
    // Another firm cannot see or change it.
    expect(
      await err(call("inventoryShares.forProject", b.ownerCtx, { projectId: a.projectId })),
    ).toBe("not_found");
    expect(await err(call("inventoryShares.revoke", b.ownerCtx, { id: r.id }))).toBe("not_found");
  });

  it("keeps partner inventory away from outside channel partners", async () => {
    const cp = as(b.ownerCtx, "channel_partner");
    expect(await err(call("partnerLinks.list", cp, {}))).toBe("forbidden");
    expect(await err(call("partnerLinks.open", cp, { id: b.partnerLinkId }))).toBe("forbidden");
    expect(
      await err(call("partnerLinks.requestHold", cp, { linkId: b.partnerLinkId, unitId })),
    ).toBe("forbidden");
  });
});

describe("the public live page", () => {
  it("shows status and, when allowed, prices; never holders, notes or other projects", async () => {
    const r = await call<{ id: string; url: string }>("inventoryShares.create", a.ownerCtx, {
      projectId: a.projectId,
      partnerName: "Open page",
    });
    const view = await openLivePage(tokenOf(r.url), meta);
    expect(view).not.toBeNull();
    const all = view!.towers.flatMap((t) => t.units);
    const mine = all.find((u) => u.id === unitId)!;
    expect(mine).toMatchObject({ status: "available", pricePaise: 9600000000n });
    expect(all.find((u) => u.unitNumber === "S-702")!.status).toBe("on_hold");
    expect(all.some((u) => u.id === otherProjectUnit)).toBe(false);
    const text = JSON.stringify(view, (_k, v: unknown) =>
      typeof v === "bigint" ? v.toString() : v,
    );
    expect(text).not.toContain("Joshi");
    expect(text).not.toContain(a.ownerUserId);
    await call("inventoryShares.update", a.ownerCtx, {
      id: r.id,
      showPrices: false,
      allowHolds: true,
    });
    const hidden = await openLivePage(tokenOf(r.url), meta);
    expect(hidden!.towers.flatMap((t) => t.units).every((u) => u.pricePaise === null)).toBe(true);
    const [s] = await rows("SELECT view_count FROM inventory_shares WHERE id = $1", [r.id]);
    expect(s!.view_count).toBe(2);
  });

  it("shows nothing for forged, swapped or switched-off links", async () => {
    const r = await call<{ id: string; url: string }>("inventoryShares.create", a.ownerCtx, {
      projectId: a.projectId,
      partnerName: "Soon off",
    });
    const token = tokenOf(r.url);
    const secret = token.split(".")[1]!;
    expect(await openLivePage(`${a.tenantId}.${"x".repeat(32)}`, meta)).toBeNull();
    expect(await openLivePage(`${b.tenantId}.${secret}`, meta)).toBeNull();
    await call("inventoryShares.revoke", a.ownerCtx, { id: r.id });
    expect(await openLivePage(token, meta)).toBeNull();
  });
});

describe("the partner firm", () => {
  it("adds the link, sees the flats live, asks for a hold that A approves", async () => {
    const r = await call<{ id: string; url: string }>("inventoryShares.create", a.ownerCtx, {
      projectId: a.projectId,
      partnerName: "Partner firm",
    });
    // Junk, its own link, and B's id with A's secret are refused.
    expect(await err(call("partnerLinks.add", b.ownerCtx, { link: "hello there" }))).toBe(
      "validation",
    );
    expect(
      await err(
        call("partnerLinks.add", a.ownerCtx, { link: r.url }), // A's own link
      ),
    ).toBe("validation");
    const { id: linkId } = await call<{ id: string }>("partnerLinks.add", b.ownerCtx, {
      link: `Here is our live inventory: ${r.url}`,
    });
    expect(await err(call("partnerLinks.add", b.ownerCtx, { link: r.url }))).toBe("validation");
    const [stored] = await rows("SELECT label, token_enc FROM partner_links WHERE id = $1", [
      linkId,
    ]);
    expect(String(stored!.token_enc)).not.toContain(tokenOf(r.url).split(".")[1]);
    // A cannot open B's saved link.
    expect(await err(call("partnerLinks.open", a.ownerCtx, { id: linkId }))).toBe("not_found");

    const opened = await call<{
      live: { view: { towers: { units: { id: string; status: string }[] }[] } } | null;
    }>("partnerLinks.open", b.ownerCtx, { id: linkId });
    const flats = opened.live!.view.towers.flatMap((t) => t.units);
    expect(flats.find((u) => u.id === unitId)!.status).toBe("available");

    // An agent of B asks; a flat of A's other project is not reachable through this link.
    const agent = as(b.ownerCtx, "sales_agent");
    expect(
      await err(
        call("partnerLinks.requestHold", agent, { linkId, unitId: otherProjectUnit, hours: 24 }),
      ),
    ).toBe("not_found");
    const { id: reqId } = await call<{ id: string }>("partnerLinks.requestHold", agent, {
      linkId,
      unitId,
      hours: 48,
      note: "Buyer visiting Sunday",
    });
    expect(await err(call("partnerLinks.requestHold", agent, { linkId, unitId, hours: 24 }))).toBe(
      "validation",
    );
    const [req] = await rows("SELECT * FROM partner_hold_requests WHERE id = $1", [reqId]);
    expect(req).toMatchObject({ tenant_id: a.tenantId, status: "pending", hours: 48 });
    expect(String(req!.requester_firm)).toContain("Partner");
    const bell = await rows(
      `SELECT user_id FROM notifications WHERE tenant_id = $1 AND kind = 'hold_request'`,
      [a.tenantId],
    );
    expect(bell.map((n) => n.user_id)).toContain(a.ownerUserId);
    expect(
      (
        await rows("SELECT action FROM audit_events WHERE tenant_id = $1 AND entity_id = $2", [
          a.tenantId,
          reqId,
        ])
      )[0]!.action,
    ).toBe("hold_request.create");
    expect(
      (
        await rows("SELECT action FROM audit_events WHERE tenant_id = $1 AND entity_id = $2", [
          b.tenantId,
          linkId,
        ])
      ).map((x) => x.action),
    ).toEqual(expect.arrayContaining(["partner_link.add", "partner_hold.request"]));

    // B cannot decide A's request; A approves and the flat is held.
    expect(await err(call("holdRequests.decide", b.ownerCtx, { id: reqId, approve: true }))).toBe(
      "not_found",
    );
    await call("holdRequests.decide", a.ownerCtx, { id: reqId, approve: true });
    const [unit] = await rows("SELECT status, hold_note FROM units WHERE id = $1", [unitId]);
    expect(unit!.status).toBe("hold");
    expect(String(unit!.hold_note)).toContain("Partner");
    expect(await err(call("holdRequests.decide", a.ownerCtx, { id: reqId, approve: false }))).toBe(
      "validation",
    );
    const again = await call<{
      live: {
        view: { towers: { units: { id: string; status: string }[] }[] };
        requests: { id: string; status: string }[];
      } | null;
    }>("partnerLinks.open", b.ownerCtx, { id: linkId });
    expect(again.live!.requests.find((x) => x.id === reqId)!.status).toBe("approved");
    expect(
      again.live!.view.towers.flatMap((t) => t.units).find((u) => u.id === unitId)!.status,
    ).toBe("on_hold");

    // Switching the link off ends B's view.
    await call("inventoryShares.revoke", a.ownerCtx, { id: r.id });
    const gone = await call<{ live: unknown }>("partnerLinks.open", b.ownerCtx, { id: linkId });
    expect(gone.live).toBeNull();
    expect(
      await err(call("partnerLinks.requestHold", b.ownerCtx, { linkId, unitId, hours: 24 })),
    ).toBe("validation");
    await call("partnerLinks.remove", b.ownerCtx, { id: linkId });
  });

  it("cannot ask for holds when the firm turned them off", async () => {
    const r = await call<{ id: string; url: string }>("inventoryShares.create", a.ownerCtx, {
      projectId: a.projectId,
      partnerName: "View only",
      allowHolds: false,
    });
    const { id: linkId } = await call<{ id: string }>("partnerLinks.add", b.ownerCtx, {
      link: r.url,
      label: "View only link",
    });
    const [free] = await rows(
      `INSERT INTO units (id, tenant_id, project_id, unit_number) VALUES (gen_random_uuid(), $1, $2, 'S-801') RETURNING id`,
      [a.tenantId, a.projectId],
    );
    expect(
      await err(
        call("partnerLinks.requestHold", b.ownerCtx, { linkId, unitId: free!.id, hours: 24 }),
      ),
    ).toBe("validation");
  });
});
