/**
 * M45 construction progress: stages per project or tower; installments linked to a stage get a
 * due date when it is done (and lose it again on "not done" unless money came in); updates and
 * site photos, with only shared ones on the buyer's page; the demand letter; settings; audit;
 * another firm's stages are not found.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { decryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import type { TenantContext } from "@/server/context";
import { buyerFile, openBuyerPortal, verifyBuyerDigits } from "@/server/domain/buyer-portal";
import { demandForPdf } from "@/server/domain/construction";
import { registry } from "@/server/ops/registry";
import { renderDemandPdf } from "@/server/pdf/demand";
import type { ConstructionData } from "@/server/queries/construction";
import type { BookingDetail } from "@/server/queries/bookings";
import { istDateKey } from "@/lib/format";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "construction-test" };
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
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const today = istDateKey(new Date());
const jpeg = () =>
  new File(
    [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2])],
    "site.jpg",
    {
      type: "image/jpeg",
    },
  );

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let session: string;

const audits = async (action: string) =>
  Number(
    (
      await rows(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2",
        [t.tenantId, action],
      )
    )[0]!.n,
  );
const view = () => call<ConstructionData>("construction.view", owner, { projectId: t.projectId });
const booking = () => call<BookingDetail>("bookings.get", owner, { id: t.bookingId });

beforeAll(async () => {
  t = await buildTenant("Construction");
  other = await buildTenant("ConstructionOther");
  owner = t.ownerCtx;
  const phone = await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const [c] = (await rows("SELECT phone_enc FROM contacts WHERE id = $1", [t.contactId])) as {
      phone_enc: string;
    }[];
    return decryptField(tx, t.tenantId, { table: "contacts", column: "phone" }, c!.phone_enc);
  });
  const r = await verifyBuyerDigits(t.buyerLinkToken, phone.slice(-4), meta);
  if (!r.ok) throw new Error(`buyer check failed: ${r.reason}`);
  session = r.session;
});

describe("stages", () => {
  it("adds, renames, orders and lists stages, and keeps other firms out", async () => {
    const before = await audits("construction.stage.create");
    const { id } = await call<{ id: string }>("construction.stage.save", owner, {
      projectId: t.projectId,
      towerId: t.towerId,
      name: "Slab 6",
      plannedOn: addDays(today, 30),
    });
    await call("construction.stage.save", owner, {
      id,
      projectId: t.projectId,
      towerId: t.towerId,
      name: "Slab 6 (tower)",
      plannedOn: addDays(today, 30),
    });
    let v = await view();
    expect(v.stages.map((s) => s.name)).toEqual([`${t.marker} Slab 5`, "Slab 6 (tower)"]);
    expect(v.stages[1]!.towerName).not.toBeNull();
    expect(v.can.manage).toBe(true);
    await call("construction.stage.move", owner, { stageId: id, direction: "up" });
    v = await view();
    expect(v.stages[0]!.id).toBe(id);
    expect(await audits("construction.stage.create")).toBe(before + 1);
    // Another firm's project or stage is not found; a tower of another project is refused.
    expect(await err(call("construction.view", owner, { projectId: other.projectId }))).toBe(
      "not_found",
    );
    expect(
      await err(
        call("construction.stage.complete", owner, {
          stageId: other.constructionStageId,
          completedOn: today,
        }),
      ),
    ).toBe("not_found");
    expect(
      await err(
        call("construction.stage.save", owner, {
          projectId: t.projectId,
          towerId: other.towerId,
          name: "x",
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("construction.stage.save", owner, {
          projectId: t.projectId,
          name: "Aadhaar 2345 6789 0123",
        }),
      ),
    ).toBe("validation");
  });
});

describe("installments waiting on a stage", () => {
  let stageId: string;
  let paymentId: string;

  it("links an installment to a stage with no due date yet", async () => {
    const b = await booking();
    stageId = b.stages.find((s) => s.name.startsWith("Slab 6 (tower) · "))!.id;
    const { id } = await call<{ id: string }>("bookings.payments.save", owner, {
      bookingId: t.bookingId,
      label: "On slab 6",
      dueOn: "",
      amount: "5,00,000",
      stageId,
    });
    paymentId = id;
    const p = (await booking()).payments.find((x) => x.id === id)!;
    expect(p.dueOn).toBeNull();
    expect(p.stageId).toBe(stageId);
    expect(p.stageName).not.toBeNull();
    // A stage of another firm is refused.
    expect(
      await err(
        call("bookings.payments.save", owner, {
          bookingId: t.bookingId,
          label: "x",
          amount: "1,000",
          stageId: other.constructionStageId,
        }),
      ),
    ).toBe("validation");
    // A stage can't be deleted while installments wait on it.
    expect(await err(call("construction.stage.delete", owner, { stageId }))).toBe("validation");
  });

  it("marking the stage done makes it due after the firm's days, with a history line", async () => {
    const before = await audits("construction.stage.complete");
    const done = addDays(today, -2);
    expect(
      await err(
        call("construction.stage.complete", owner, { stageId, completedOn: addDays(today, 1) }),
      ),
    ).toBe("validation");
    const r = await call<{ demanded: number; dueOn: string }>(
      "construction.stage.complete",
      owner,
      {
        stageId,
        completedOn: done,
      },
    );
    expect(r.demanded).toBe(1);
    expect(r.dueOn).toBe(addDays(done, 15));
    const p = (await booking()).payments.find((x) => x.id === paymentId)!;
    expect(p.dueOn).toBe(addDays(done, 15));
    expect(p.demandedOn).toBe(done);
    expect(await audits("construction.stage.complete")).toBe(before + 1);
    const acts = await rows(
      "SELECT data FROM activities WHERE tenant_id = $1 AND lead_id = $2 AND kind = 'demand'",
      [t.tenantId, t.leadId],
    );
    expect(acts).toHaveLength(1);
    expect((acts[0]!.data as { event: string }).event).toBe("raised");
    // Done twice is refused.
    expect(
      await err(call("construction.stage.complete", owner, { stageId, completedOn: done })),
    ).toBe("validation");
    // A new installment linked to a done stage is due at once.
    const { id } = await call<{ id: string }>("bookings.payments.save", owner, {
      bookingId: t.bookingId,
      label: "Late link",
      amount: "1,000",
      stageId,
    });
    expect((await booking()).payments.find((x) => x.id === id)!.dueOn).toBe(addDays(done, 15));
    await call("bookings.payments.delete", owner, { paymentId: id });
  });

  it("the demand letter has the facts and renders; only for a demanded installment", async () => {
    const d = await withTenant(owner, (tx) => demandForPdf(tx, owner, paymentId));
    expect(d.label).toBe("On slab 6");
    expect(d.amountPaise).toBe(5_00_000_00n);
    expect(d.stageName).toBe("Slab 6 (tower)");
    const bytes = await renderDemandPdf(
      {
        ...d,
        unit: "Flat 101",
        firm: { name: "Firm", legalName: null, address: null, city: null },
        issuedOn: today,
        by: "Owner",
        at: "now",
      },
      (k) => k,
    );
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    // The fixture's token installment is not demanded by a stage; another firm's is not found.
    expect(await err(withTenant(owner, (tx) => demandForPdf(tx, owner, t.bookingPaymentId)))).toBe(
      "not_found",
    );
    expect(
      await err(withTenant(owner, (tx) => demandForPdf(tx, owner, other.bookingPaymentId))),
    ).toBe("not_found");
  });

  it("'not done' puts unpaid installments back to waiting", async () => {
    const r = await call<{ reopened: number }>("construction.stage.reopen", owner, { stageId });
    expect(r.reopened).toBe(1);
    const p = (await booking()).payments.find((x) => x.id === paymentId)!;
    expect(p.dueOn).toBeNull();
    expect(p.demandedOn).toBeNull();
    expect(await audits("construction.stage.reopen")).toBe(1);
  });

  it("the firm's demand days setting is saved and audited", async () => {
    await call("construction.settings", owner, { days: 7 });
    expect((await view()).demandDays).toBe(7);
    const r = await call<{ dueOn: string }>("construction.stage.complete", owner, {
      stageId,
      completedOn: today,
    });
    expect(r.dueOn).toBe(addDays(today, 7));
    expect(await err(call("construction.settings", owner, { days: 400 }))).toBe("validation");
    expect(await audits("settings.demand_days")).toBe(1);
  });
});

describe("site updates and the buyer's page", () => {
  it("posts updates with photos; buyers see only shared ones", async () => {
    const shared = await call<{ id: string }>("construction.update.save", owner, {
      projectId: t.projectId,
      title: "Slab 6 cast",
      body: "Shuttering off next week.",
      postedOn: today,
      sharedWithBuyers: true,
    });
    const internal = await call<{ id: string }>("construction.update.save", owner, {
      projectId: t.projectId,
      title: "Labour shortage",
      postedOn: today,
      sharedWithBuyers: false,
    });
    expect(
      await err(
        call("construction.update.save", owner, {
          projectId: t.projectId,
          title: "Later",
          postedOn: addDays(today, 3),
        }),
      ),
    ).toBe("validation");
    const photo = await call<{ id: string }>("construction.photo.add", owner, {
      updateId: shared.id,
      file: jpeg(),
    });
    const hidden = await call<{ id: string }>("construction.photo.add", owner, {
      updateId: internal.id,
      file: jpeg(),
    });
    // Only photos.
    expect(
      await err(
        call("construction.photo.add", owner, {
          updateId: shared.id,
          file: new File([new TextEncoder().encode("%PDF-1.4 x")], "a.pdf", {
            type: "application/pdf",
          }),
        }),
      ),
    ).toBe("validation");
    const v = await view();
    expect(v.updates.find((u) => u.id === shared.id)!.photos).toHaveLength(1);
    expect(await audits("construction.photo.add")).toBe(2);

    const g = await openBuyerPortal(t.buyerLinkToken, session);
    if (g.state !== "open") throw new Error("portal not open");
    const c = g.view.construction!;
    expect(c.updates.map((u) => u.title)).toContain("Slab 6 cast");
    expect(c.updates.map((u) => u.title)).not.toContain("Labour shortage");
    expect(c.progress.total).toBeGreaterThanOrEqual(2);
    expect(g.view.payments.find((p) => p.label === "On slab 6")!.stageName).not.toBeNull();
    // The buyer may open the shared photo, not the internal one; without a session, nothing.
    expect(await buyerFile(t.buyerLinkToken, session, photo.id, meta)).not.toBeNull();
    expect(await buyerFile(t.buyerLinkToken, session, hidden.id, meta)).toBeNull();
    expect(await buyerFile(t.buyerLinkToken, null, photo.id, meta)).toBeNull();
    expect(await buyerFile(t.buyerLinkToken, session, other.constructionPhotoId, meta)).toBeNull();

    // Removing a photo and deleting an update are audited.
    await call("construction.photo.remove", owner, { attachmentId: hidden.id });
    await call("construction.update.delete", owner, { updateId: internal.id });
    expect((await view()).updates.find((u) => u.id === internal.id)).toBeUndefined();
    expect(await audits("construction.update.delete")).toBe(1);
    expect(
      await err(
        call("construction.update.delete", owner, { updateId: other.constructionUpdateId }),
      ),
    ).toBe("not_found");
  });
});
