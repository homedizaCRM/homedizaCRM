/**
 * M47 firm expenses and profit: recording expenses (GST inside, future days and Aadhaar-shaped
 * notes refused), who may record and who may see profit, carrying regular costs into the next
 * month once, the profit view adding invoices, expenses and the costs the CRM already holds, the
 * eight-year retention, audit, and another firm's expenses not found.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { adSpends, expenses, invoices } from "@/server/db/schema";
import { runRetentionSweep } from "@/server/jobs/handlers";
import { registry } from "@/server/ops/registry";
import { resolvePermissions } from "@/server/policy";
import type { ExpenseListData, ProfitData } from "@/server/queries/finance";
import { sameDayNextMonth } from "@/lib/finance";
import { financialYear, istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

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
const month = today.slice(0, 7);
const prevMonthOf = (m: string) => {
  const [y, mm] = m.split("-").map(Number) as [number, number];
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, "0")}`;
};

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
const as = (role: "sales_manager" | "sales_agent" | "accounts" | "telecaller"): TenantContext => ({
  ...owner,
  role,
  permissions: resolvePermissions(role, [], []),
});
const audits = async (action: string) =>
  Number(
    (
      await rows(
        "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = $2",
        [t.tenantId, action],
      )
    )[0]!.n,
  );

beforeAll(async () => {
  t = await buildTenant("Finance");
  other = await buildTenant("FinanceOther");
  owner = t.ownerCtx;
});

describe("expenses", () => {
  let id: string;
  it("records an expense with GST inside; refuses future days, too much GST and Aadhaar", async () => {
    id = (
      await call<{ id: string }>("expense.create", owner, {
        spentOn: today,
        category: "office",
        amount: "11,800",
        gst: "1,800",
        paidTo: "Navrang Stationers",
        mode: "upi",
        projectId: t.projectId,
      })
    ).id;
    const future = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
    expect(
      await err(
        call("expense.create", owner, { spentOn: future, category: "rent", amount: "1 L" }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("expense.create", owner, {
          spentOn: today,
          category: "rent",
          amount: "1,000",
          gst: "2,000",
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("expense.create", owner, {
          spentOn: today,
          category: "other",
          amount: "500",
          note: "Aadhaar 2345 6789 0123",
        }),
      ),
    ).toBe("validation");
    expect(await audits("expense.create")).toBe(1);
    const a = (
      await rows(
        "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'expense.create'",
        [t.tenantId],
      )
    )[0]!.after as Record<string, unknown>;
    expect(a.amountRupees).toBe(11800);
    expect(JSON.stringify(a)).not.toContain("Navrang");
  });

  it("lists a month with totals; only expense.manage changes it; another firm's is not found", async () => {
    const l = await call<ExpenseListData>("finance.expenses", owner, { month });
    expect(l.rows.find((r) => r.id === id)!.projectName).toBeTruthy();
    expect(l.byCategory.office).toBeGreaterThanOrEqual(11_800_00n);
    expect(l.gstPaise).toBeGreaterThanOrEqual(1_800_00n);
    // Accounts records and sees; a sales agent and a telecaller do neither.
    await call("expense.update", as("accounts"), {
      expenseId: id,
      spentOn: today,
      category: "office",
      amount: "12,980",
      gst: "1,980",
      projectId: "",
    });
    expect(await err(call("finance.expenses", as("sales_agent"), { month }))).toBe("forbidden");
    expect(
      await err(
        call("expense.create", as("telecaller"), { spentOn: today, category: "rent", amount: "1" }),
      ),
    ).toBe("forbidden");
    expect(
      await err(
        call("expense.update", owner, {
          expenseId: other.expenseId,
          spentOn: today,
          category: "office",
          amount: "1",
        }),
      ),
    ).toBe("not_found");
    expect(await err(call("expense.delete", owner, { expenseId: other.expenseId }))).toBe(
      "not_found",
    );
    expect(
      await err(call("expense.bill.remove", owner, { attachmentId: other.expenseBillId })),
    ).toBe("not_found");
  });

  it("carries last month's regular costs into this month once", async () => {
    const last = prevMonthOf(month);
    const rentId = uuidv7();
    await withTenant(owner, (tx) =>
      tx.insert(expenses).values([
        {
          id: rentId,
          tenantId: t.tenantId,
          spentOn: `${last}-05`,
          category: "rent",
          amountPaise: 45_000_00n,
          recurring: true,
          createdBy: t.ownerUserId,
        },
        {
          id: uuidv7(),
          tenantId: t.tenantId,
          spentOn: `${last}-09`,
          category: "travel",
          amountPaise: 2_000_00n,
          recurring: false,
          createdBy: t.ownerUserId,
        },
      ]),
    );
    const before = await call<ExpenseListData>("finance.expenses", owner, { month });
    expect(before.regularWaiting).toBe(1);
    const r = await call<{ count: number }>("expense.copyRegular", owner, { month });
    expect(r.count).toBe(1);
    const copy = (
      await rows(
        "SELECT spent_on::text AS d, amount_paise::text AS a FROM expenses WHERE copied_from_id = $1",
        [rentId],
      )
    )[0]!;
    // Same day as last month, never after today.
    expect(copy.d).toBe([sameDayNextMonth(`${last}-05`), today].sort()[0]);
    expect(copy.a).toBe(String(45_000_00n));
    expect(await err(call("expense.copyRegular", owner, { month }))).toBe("validation");
    expect((await call<ExpenseListData>("finance.expenses", owner, { month })).regularWaiting).toBe(
      0,
    );
    expect(await audits("expense.copy")).toBe(1);
  });

  it("deletes an expense", async () => {
    await call("expense.delete", owner, { expenseId: id });
    expect(await rows("SELECT id FROM expenses WHERE id = $1", [id])).toEqual([]);
    expect(await audits("expense.delete")).toBe(1);
  });
});

describe("profit", () => {
  it("adds issued invoices, expenses less GST, and ad spend; drafts don't count", async () => {
    const fy = financialYear(today);
    const before = await call<ProfitData>("finance.profit", owner, { fy });
    await withTenant(owner, async (tx) => {
      const base = {
        tenantId: t.tenantId,
        billedName: "Shivalik Developers",
        billedStateCode: "24",
        supplierStateCode: "24",
        placeOfSupply: "24",
        invoiceDate: today,
        taxablePaise: 1_00_000_00n,
        cgstPaise: 9_000_00n,
        sgstPaise: 9_000_00n,
        totalPaise: 1_18_000_00n,
        createdBy: t.ownerUserId,
      };
      await tx.insert(invoices).values([
        {
          ...base,
          id: uuidv7(),
          status: "issued",
          number: "FIN/TEST/0001",
          fy,
          seq: 9001,
          issuedAt: new Date(),
          issuedBy: t.ownerUserId,
        },
        { ...base, id: uuidv7(), status: "draft" },
      ]);
      await tx.insert(adSpends).values({
        id: uuidv7(),
        tenantId: t.tenantId,
        month: `${month}-01`,
        source: "portal",
        label: "finance-test",
        amountPaise: 5_000_00n,
        createdBy: t.ownerUserId,
      });
    });
    await call("expense.create", owner, {
      spentOn: today,
      category: "professional",
      amount: "23,600",
      gst: "3,600",
    });
    const after = await call<ProfitData>("finance.profit", owner, { fy });
    expect(after.incomePaise - before.incomePaise).toBe(1_00_000_00n);
    expect(after.incomeByLine.other - before.incomeByLine.other).toBe(1_00_000_00n);
    expect(after.gst.collectedPaise - before.gst.collectedPaise).toBe(18_000_00n);
    expect(after.expensesByCategory.professional - before.expensesByCategory.professional).toBe(
      20_000_00n,
    );
    expect(after.gst.paidPaise - before.gst.paidPaise).toBe(3_600_00n);
    expect(after.autoCosts.adSpend - before.autoCosts.adSpend).toBe(5_000_00n);
    expect(after.costsPaise - before.costsPaise).toBe(25_000_00n);
    expect(after.profitPaise - before.profitPaise).toBe(75_000_00n);
    const m = after.months.find((x) => x.month === month)!;
    const mb = before.months.find((x) => x.month === month)!;
    expect(m.profit - mb.profit).toBe(75_000_00n);
    expect(after.months).toHaveLength(12);
  });

  it("is for finance.read only; accounts sees it, a sales manager doesn't", async () => {
    expect((await call<ProfitData>("finance.profit", as("accounts"), { fy: null })).fy).toBe(
      financialYear(today),
    );
    expect(await err(call("finance.profit", as("sales_manager"), { fy: null }))).toBe("forbidden");
    // A made-up year falls back to this one.
    expect((await call<ProfitData>("finance.profit", owner, { fy: "2026-29" })).fy).toBe(
      financialYear(today),
    );
  });

  it("retention removes expenses older than eight years", async () => {
    const old = uuidv7();
    await withTenant(owner, (tx) =>
      tx.insert(expenses).values({
        id: old,
        tenantId: t.tenantId,
        spentOn: "2015-06-01",
        category: "rent",
        amountPaise: 10_000_00n,
        createdBy: t.ownerUserId,
      }),
    );
    await runRetentionSweep(t.tenantId);
    expect(await rows("SELECT id FROM expenses WHERE id = $1", [old])).toEqual([]);
    expect(
      Number(
        (
          await rows("SELECT count(*)::int AS n FROM expenses WHERE tenant_id = $1", [t.tenantId])
        )[0]!.n,
      ),
    ).toBeGreaterThan(0);
  });
});
