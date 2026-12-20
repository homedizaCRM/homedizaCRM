/**
 * M22 brokerage collections: ageing, what is not billed yet, follow-up notes and their reminder,
 * TDS certificates, the statement of account, the CA export and retention.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import {
  collectionNudges,
  partyStatement,
  pruneInvoiceFollowups,
} from "@/server/domain/collections";
import { registry } from "@/server/ops/registry";
import type { CollectionsData } from "@/server/queries/collections";
import { ageingBucket, daysPastDue } from "@/lib/collections";
import { istDateKey } from "@/lib/format";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "collections-test" };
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
const today = () => istDateKey(new Date());
const shift = (days: number) => istDateKey(new Date(Date.now() + days * 86_400_000));

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
const view = () => call<CollectionsData>("collections.view", owner, {});

beforeAll(async () => {
  t = await buildTenant("Collect");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
});

describe("ageing", () => {
  it("counts days past the due date into five buckets", () => {
    expect(daysPastDue("2026-12-01", "2026-12-20")).toBe(19);
    expect(daysPastDue(null, "2026-12-20")).toBe(0);
    expect(ageingBucket(-3)).toBe("notDue");
    expect(ageingBucket(0)).toBe("notDue");
    expect(ageingBucket(1)).toBe("d1_30");
    expect(ageingBucket(30)).toBe("d1_30");
    expect(ageingBucket(31)).toBe("d31_60");
    expect(ageingBucket(61)).toBe("d61_90");
    expect(ageingBucket(91)).toBe("d90plus");
  });
});

describe("the collections view", () => {
  it("is for invoice staff only", async () => {
    expect(await err(call("collections.view", agent, {}))).toBe("forbidden");
  });

  it("shows the balance by age and payer, TDS awaited and what is not billed", async () => {
    const v = await view();
    const inv = v.invoices.find((i) => i.id === t.invoiceId)!;
    // ₹1,18,000 billed, ₹10,000 received and ₹500 TDS.
    expect(inv.balancePaise).toBe(10_750_000n);
    const bucket = ageingBucket(daysPastDue("2026-10-20", today()));
    expect(inv.bucket).toBe(bucket);
    expect(v.totals[bucket]).toBe(10_750_000n);
    expect(v.outstandingPaise).toBe(10_750_000n);
    const party = v.parties.find((p) => p.developerId === t.developerId)!;
    expect(party.totalPaise).toBe(10_750_000n);
    expect(inv.followup?.note).toContain(t.marker);
    expect(v.tds.awaiting.map((a) => a.paymentId)).toContain(t.invoicePaymentId);
    // The draft is not money owed yet.
    expect(v.invoices.map((i) => i.id)).not.toContain(t.draftInvoiceId);
  });
});

describe("follow-ups", () => {
  it("need invoice.manage, a real note and a day not in the past", async () => {
    const ok = { invoiceId: t.invoiceId, note: "Called their accounts team." };
    expect(await err(call("collections.followup", agent, ok))).toBe("forbidden");
    expect(await err(call("collections.followup", owner, { ...ok, note: "x" }))).toBe("validation");
    expect(
      await err(call("collections.followup", owner, { ...ok, note: "PAN 2345 6789 0123 given" })),
    ).toBe("validation");
    expect(await err(call("collections.followup", owner, { ...ok, nextOn: shift(-2) }))).toBe(
      "validation",
    );
    expect(
      await err(call("collections.followup", owner, { ...ok, invoiceId: t.draftInvoiceId })),
    ).toBe("validation");
  });

  it("the newest note drives the list; the audit keeps the dates, not the text", async () => {
    await call("collections.followup", owner, {
      invoiceId: t.invoiceId,
      note: "Director signing on Friday.",
      promisedOn: shift(5),
      nextOn: shift(3),
    });
    const inv = (await view()).invoices.find((i) => i.id === t.invoiceId)!;
    expect(inv.followup).toMatchObject({ note: "Director signing on Friday.", nextOn: shift(3) });
    const [a] = await rows(
      "SELECT after::text AS d FROM audit_events WHERE tenant_id = $1 AND action = 'invoice.followup' ORDER BY seq DESC LIMIT 1",
      [t.tenantId],
    );
    expect(a!.d).toContain(shift(3));
    expect(a!.d).not.toContain("Director");
    const list = await call<{ rows: { note: string }[] }>("collections.followups", owner, {
      invoiceId: t.invoiceId,
    });
    expect(list.rows[0]!.note).toBe("Director signing on Friday.");
  });

  it("reminds the writer once when the follow-up day comes, while the invoice is open", async () => {
    expect((await collectionNudges(t.tenantId)).followups).toBe(0);
    await rows(
      "UPDATE invoice_followups SET next_on = $1 WHERE id = (SELECT id FROM invoice_followups WHERE invoice_id = $2 ORDER BY created_at DESC LIMIT 1)",
      [today(), t.invoiceId],
    );
    expect((await collectionNudges(t.tenantId)).followups).toBe(1);
    expect((await collectionNudges(t.tenantId)).followups).toBe(0);
    const [n] = await rows(
      "SELECT user_id, data FROM notifications WHERE tenant_id = $1 AND kind = 'collection_followup'",
      [t.tenantId],
    );
    expect(n!.user_id).toBe(t.ownerUserId);
    expect(n!.data).toMatchObject({ invoiceId: t.invoiceId });
  });
});

describe("TDS certificates", () => {
  it("are marked received and leave the awaited list; both ways audited", async () => {
    const input = { paymentId: t.invoicePaymentId, receivedOn: today() };
    expect(await err(call("collections.tdsCertificate", agent, input))).toBe("forbidden");
    expect(
      await err(call("collections.tdsCertificate", owner, { ...input, receivedOn: shift(3) })),
    ).toBe("validation");
    await call("collections.tdsCertificate", owner, input);
    expect((await view()).tds.awaiting.map((a) => a.paymentId)).not.toContain(t.invoicePaymentId);
    await call("collections.tdsCertificate", owner, { ...input, receivedOn: null });
    expect((await view()).tds.awaiting.map((a) => a.paymentId)).toContain(t.invoicePaymentId);
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'invoice.tds_certificate'",
      [t.tenantId],
    );
    expect(n!.n).toBe(2);
  });
});

describe("statement of account", () => {
  it("adds up the developer's invoices, payments and balance and renders a PDF", async () => {
    const s = await withTenant({ tenantId: t.tenantId, userId: t.ownerUserId }, (tx) =>
      partyStatement(tx, t.developerId),
    );
    expect(s.lines.map((l) => l.id)).toEqual([t.invoiceId]);
    expect(s.invoicedPaise).toBe(11_800_000n);
    expect(s.receivedPaise).toBe(1_000_000n);
    expect(s.tdsPaise).toBe(50_000n);
    expect(s.balancePaise).toBe(10_750_000n);
    const { renderAccountStatementPdf } = await import("@/server/pdf/account-statement");
    const bytes = await renderAccountStatementPdf({ ...s, by: "Owner", at: "now" }, (k) => k);
    expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");
  });
});

describe("retention", () => {
  it("drops notes on settled invoices after two years and keeps open ones", async () => {
    await rows(
      "UPDATE invoice_followups SET created_at = now() - interval '800 days' WHERE tenant_id = $1",
      [t.tenantId],
    );
    const prune = () => withTenant({ tenantId: t.tenantId }, (tx) => pruneInvoiceFollowups(tx));
    expect(await prune()).toBe(0);
    await rows("UPDATE invoices SET status = 'paid' WHERE id = $1", [t.invoiceId]);
    expect(await prune()).toBeGreaterThan(0);
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM invoice_followups WHERE tenant_id = $1",
      [t.tenantId],
    );
    expect(n!.n).toBe(0);
  });
});
