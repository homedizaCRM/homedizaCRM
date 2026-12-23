/**
 * M42 possession and handover: the panel and list stay in booking scope; dates, checklist, snags
 * and the keys handover are saved and audited (the booking moves to possession, the lead's
 * timeline says so); the buyer reports and accepts snags only through a live link with a session;
 * reminders go 30 and 7 days before, once per date, to the agent and (with consent) the buyer;
 * erasure clears what the buyer typed.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { encryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import { consents, contacts } from "@/server/db/schema";
import { decryptField } from "@/server/crypto";
import { verifyBuyerDigits, openBuyerPortal, type BuyerGate } from "@/server/domain/buyer-portal";
import {
  buyerAcceptSnag,
  buyerReportSnag,
  ERASED_SNAG,
  erasePossessionText,
  sweepPossessionReminders,
} from "@/server/domain/possession";
import type { EmailOut } from "@/server/domain/payment-reminders";
import { registry } from "@/server/ops/registry";
import type { PossessionData, PossessionListData } from "@/server/queries/possession";
import { istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { eq } from "drizzle-orm";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "possession-test" };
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
// Noon IST, inside the reminder hours.
const noonIst = (d: string) => new Date(`${d}T06:30:00Z`);
const today = istDateKey(new Date());

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let partner: TenantContext;
let token: string;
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
const view = () => call<PossessionData>("possession.get", owner, { bookingId: t.bookingId });

beforeAll(async () => {
  t = await buildTenant("Possession");
  other = await buildTenant("PossessionOther");
  owner = t.ownerCtx;
  partner = (await loadTenantContext(
    t.tenantId,
    {
      userId: t.channelPartnerUserId,
      userName: "Partner",
      email: "partner@example.com",
      sessionId: "p",
    },
    meta,
  ))!;
  token = t.buyerLinkToken;
  const phone = await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const [c] = (await rows("SELECT phone_enc FROM contacts WHERE id = $1", [t.contactId])) as {
      phone_enc: string;
    }[];
    return decryptField(tx, t.tenantId, { table: "contacts", column: "phone" }, c!.phone_enc);
  });
  const r = await verifyBuyerDigits(token, phone.slice(-4), meta);
  if (!r.ok) throw new Error(`buyer check failed: ${r.reason}`);
  session = r.session;
});

describe("the possession panel", () => {
  it("shows the fixture's offer and snag, works out the status, and stays in scope", async () => {
    const v = await view();
    expect(v.offerOn).toBe("2026-12-01");
    expect(v.openSnags).toBe(1);
    expect(v.status).toBe("snagging");
    expect(v.progress).toEqual({ done: 1, total: 7 });
    expect(v.can.manage).toBe(true);
    // Another firm's booking is not found.
    expect(await err(call("possession.get", owner, { bookingId: other.bookingId }))).toBe(
      "not_found",
    );
  });

  it("saves dates and notes, moves the booking's possession date and resets reminders", async () => {
    const before = await audits("possession.update");
    const on = addDays(today, 20);
    await call("possession.save", owner, {
      bookingId: t.bookingId,
      possessionOn: on,
      offerOn: "2026-12-01",
      inspectionOn: addDays(today, 5),
      notes: "Developer handover desk at the site office.",
    });
    const v = await view();
    expect(v.possessionOn).toBe(on);
    expect(v.daysLeft).toBe(20);
    expect(v.notes).toContain("handover desk");
    expect(await audits("possession.update")).toBe(before + 1);
    expect(
      await err(
        call("possession.save", owner, {
          bookingId: t.bookingId,
          possessionOn: on,
          offerOn: null,
          inspectionOn: null,
          notes: "Aadhaar 2345 6789 0123",
        }),
      ),
    ).toBe("validation");
  });

  it("ticks and unticks checklist items", async () => {
    await call("possession.checklist", owner, {
      bookingId: t.bookingId,
      item: "occupancy_certificate",
      doneOn: today,
    });
    let v = await view();
    expect(v.checklist.occupancy_certificate).toBe(today);
    expect(v.progress.done).toBe(2);
    await call("possession.checklist", owner, {
      bookingId: t.bookingId,
      item: "occupancy_certificate",
      doneOn: null,
    });
    v = await view();
    expect(v.checklist.occupancy_certificate).toBeUndefined();
    expect(await audits("possession.checklist")).toBe(2);
  });
});

describe("snags", () => {
  it("staff add, fix and reopen snags; the status follows", async () => {
    const { id } = await call<{ id: string }>("snag.add", owner, {
      bookingId: t.bookingId,
      room: "bathroom",
      description: "Shower drain is slow",
    });
    let v = await view();
    expect(v.openSnags).toBe(2);
    for (const s of v.snags.filter((x) => x.status === "open"))
      await call("snag.status", owner, { snagId: s.id, status: "fixed" });
    v = await view();
    expect(v.openSnags).toBe(0);
    expect(v.status).toBe("ready");
    expect(v.snags.find((s) => s.id === id)!.fixedOn).toBe(today);
    await call("snag.status", owner, { snagId: id, status: "open" });
    v = await view();
    expect(v.snags.find((s) => s.id === id)!.fixedOn).toBeNull();
    await call("snag.status", owner, { snagId: id, status: "fixed" });
    expect(await err(call("snag.status", owner, { snagId: other.snagId, status: "fixed" }))).toBe(
      "not_found",
    );
  });

  it("the buyer reports a snag and accepts a fixed one, only with a session", async () => {
    const before = (await view()).snags.length;
    expect(
      await buyerReportSnag(token, null, { room: "kitchen", description: "Chimney rattles" }, meta),
    ).toEqual({ ok: false, reason: "gone" });
    expect(
      await buyerReportSnag(
        token,
        session,
        { room: "kitchen", description: "Chimney rattles" },
        meta,
      ),
    ).toEqual({ ok: true });
    const v = await view();
    expect(v.snags.length).toBe(before + 1);
    const mine = v.snags.find((s) => s.description === "Chimney rattles")!;
    expect(mine.source).toBe("buyer");
    expect(mine.reportedByName).toBeNull();
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM notifications WHERE tenant_id = $1 AND kind = 'snag_reported'",
      [t.tenantId],
    );
    expect(Number(n!.n)).toBe(1);
    // The buyer's page shows it, with no staff names.
    const g = (await openBuyerPortal(token, session)) as Extract<BuyerGate, { state: "open" }>;
    expect(g.view.possession.snags.some((s) => s.description === "Chimney rattles")).toBe(true);
    // Only fixed snags can be accepted, and only this booking's.
    expect(await buyerAcceptSnag(token, session, mine.id, meta)).toEqual({
      ok: false,
      reason: "gone",
    });
    const fixed = v.snags.find((s) => s.status === "fixed")!;
    expect(await buyerAcceptSnag(token, session, fixed.id, meta)).toEqual({ ok: true });
    expect((await view()).snags.find((s) => s.id === fixed.id)!.status).toBe("accepted");
    expect(await buyerAcceptSnag(token, session, other.snagId, meta)).toEqual({
      ok: false,
      reason: "gone",
    });
  });
});

describe("handover", () => {
  it("hands over the keys once: booking to possession, timeline, audit; undo works", async () => {
    expect(
      await err(
        call("possession.handOver", owner, {
          bookingId: t.bookingId,
          handedOverOn: addDays(today, 3),
          keysCount: 2,
        }),
      ),
    ).toBe("validation");
    const r = await call<{ openSnags: number }>("possession.handOver", owner, {
      bookingId: t.bookingId,
      handedOverOn: today,
      keysCount: 3,
    });
    expect(r.openSnags).toBe(1);
    const v = await view();
    expect(v.status).toBe("handed_over");
    expect(v.checklist.keys).toBe(today);
    expect(v.keysCount).toBe(3);
    expect(v.handedOverByName).toBeTruthy();
    const [b] = await rows("SELECT stage FROM bookings WHERE id = $1", [t.bookingId]);
    expect(b!.stage).toBe("possession");
    const [a] = await rows(
      "SELECT count(*)::int AS n FROM activities WHERE lead_id = $1 AND kind = 'possession' AND data->>'event' = 'handed_over'",
      [t.leadId],
    );
    expect(Number(a!.n)).toBe(1);
    expect(
      await err(
        call("possession.handOver", owner, {
          bookingId: t.bookingId,
          handedOverOn: today,
          keysCount: 1,
        }),
      ),
    ).toBe("validation");
    await call("possession.undoHandOver", owner, { bookingId: t.bookingId });
    expect((await view()).handedOverOn).toBeNull();
    expect(await audits("possession.hand_over")).toBe(1);
    expect(await audits("possession.undo_hand_over")).toBe(1);
  });

  it("lists the booking while possession is near or snags are open", async () => {
    const l = await call<PossessionListData>("possession.list", owner, {});
    const row = l.rows.find((r) => r.bookingId === t.bookingId)!;
    expect(row.daysLeft).toBe(20);
    expect(row.openSnags).toBe(1);
    // A member without booking access can't read the list.
    expect(await err(call("possession.list", partner, {}))).toBe("forbidden");
  });
});

describe("reminders", () => {
  it("sends the 30-day and 7-day reminders once each, with a buyer email given consent", async () => {
    // The buyer has an email and servicing consent.
    await withTenant({ tenantId: t.tenantId }, async (tx) => {
      await tx
        .update(contacts)
        .set({
          emailEnc: await encryptField(
            tx,
            t.tenantId,
            { table: "contacts", column: "email" },
            "buyer@example.com",
          ),
        })
        .where(eq(contacts.id, t.contactId));
      await tx.insert(consents).values({
        id: uuidv7(),
        tenantId: t.tenantId,
        contactId: t.contactId,
        purpose: "servicing",
        source: "walk_in",
        noticeVersion: 1,
      });
    });
    const sent: EmailOut[] = [];
    const send = async (e: EmailOut[]) => {
      sent.push(...e);
    };
    const on = (await view()).possessionOn!;
    // At night nothing goes.
    expect(
      await sweepPossessionReminders(t.tenantId, new Date(`${addDays(on, -25)}T18:00:00Z`), {
        send,
      }),
    ).toEqual({ staff: 0, emailed: 0 });
    // 25 days before: the 30-day reminder, once.
    const r1 = await sweepPossessionReminders(t.tenantId, noonIst(addDays(on, -25)), { send });
    expect(r1).toEqual({ staff: 1, emailed: 1 });
    expect(sent[0]!.to).toBe("buyer@example.com");
    expect(sent[0]!.text).toContain("snag");
    expect(await sweepPossessionReminders(t.tenantId, noonIst(addDays(on, -24)), { send })).toEqual(
      { staff: 0, emailed: 0 },
    );
    // 7 days before: the 7-day one.
    expect(await sweepPossessionReminders(t.tenantId, noonIst(addDays(on, -7)), { send })).toEqual({
      staff: 1,
      emailed: 1,
    });
    expect(await sweepPossessionReminders(t.tenantId, noonIst(addDays(on, -6)), { send })).toEqual({
      staff: 0,
      emailed: 0,
    });
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM notifications WHERE tenant_id = $1 AND kind = 'possession_due' AND data->>'bookingId' = $2",
      [t.tenantId, t.bookingId],
    );
    expect(Number(n!.n)).toBe(2);
    expect(await audits("possession.remind")).toBe(2);
    // Moving the date gives fresh reminders.
    await call("possession.save", owner, {
      bookingId: t.bookingId,
      possessionOn: addDays(on, 40),
      offerOn: "2026-12-01",
      inspectionOn: null,
      notes: null,
    });
    const v = await view();
    expect(v.reminded30On).toBeNull();
    expect(v.reminded7On).toBeNull();
  });
});

describe("erasure", () => {
  it("clears what the buyer typed and the handover notes", async () => {
    await call("possession.save", owner, {
      bookingId: t.bookingId,
      possessionOn: (await view()).possessionOn,
      offerOn: null,
      inspectionOn: null,
      notes: "Buyer prefers mornings.",
    });
    const n = await withTenant({ tenantId: t.tenantId }, (tx) =>
      erasePossessionText(tx, [t.leadId]),
    );
    expect(n).toBe(1);
    const v = await view();
    expect(v.notes).toBeNull();
    expect(v.snags.find((s) => s.source === "buyer")!.description).toBe(ERASED_SNAG);
    expect(
      v.snags.filter((s) => s.source === "staff").every((s) => s.description !== ERASED_SNAG),
    ).toBe(true);
  });
});
