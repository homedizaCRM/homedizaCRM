/**
 * M25 home loan desk: starting and updating a loan file, its rules, the booking's loan fields
 * following it, the document checklist, the referral fee, scope, reminders and erasure.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { loanNudges } from "@/server/domain/loans";
import { registry } from "@/server/ops/registry";
import type { BookingLoanData, LoanDeskData } from "@/server/queries/loans";
import { addDays, emiPaise, loanFeePaise, rateLabel } from "@/lib/loans";
import { istDateKey } from "@/lib/format";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "loans-test" };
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

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
const loan = async () =>
  (await call<BookingLoanData>("loans.forBooking", owner, { bookingId: t.bookingId })).loan!;

beforeAll(async () => {
  t = await buildTenant("Loans");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  // Start from a booking with no loan file.
  await call("loans.delete", owner, { bookingId: t.bookingId });
});

describe("loan maths", () => {
  it("works out EMI, the referral fee and labels", () => {
    // ₹50 L at 8.5 % for 20 years ≈ ₹43,391 a month.
    const emi = emiPaise(50_00_000_00n, 850, 240);
    expect(Number(emi) / 100).toBeGreaterThan(43_380);
    expect(Number(emi) / 100).toBeLessThan(43_400);
    expect(emiPaise(12_000_00n, 0, 12)).toBe(1_000_00n);
    expect(loanFeePaise(40_00_000_00n, 35)).toBe(14_000_00n);
    expect(rateLabel(850)).toBe("8.5 %");
    expect(rateLabel(900)).toBe("9 %");
    expect(addDays("2026-12-25", 10)).toBe("2027-01-04");
  });
});

describe("a loan file", () => {
  it("starts with the standard document list and sets the booking's loan fields", async () => {
    await call("loans.save", owner, {
      bookingId: t.bookingId,
      status: "docs_pending",
      bank: "HDFC Bank",
      applied: "40 L",
      ratePercent: "8.5",
      tenureYears: "20",
      feePercent: "0.35",
    });
    const l = await loan();
    expect(l.status).toBe("docs_pending");
    expect(l.docsTotal).toBe(10);
    expect(l.docsDone).toBe(0);
    expect(l.rateBps).toBe(850);
    expect(l.tenureMonths).toBe(240);
    expect(l.emiPaise).toBeGreaterThan(0n);
    const [b] = await rows(
      "select loan_bank, loan_amount_paise, loan_status from bookings where id = $1",
      [t.bookingId],
    );
    expect(b).toMatchObject({
      loan_bank: "HDFC Bank",
      loan_amount_paise: "400000000",
      loan_status: null,
    });
    const [a] = await rows(
      "select count(*)::int n from audit_events where tenant_id = $1 and action = 'loan.create'",
      [t.tenantId],
    );
    expect(a!.n).toBe(1);
  });

  it("needs a sanctioned amount once sanctioned, and pays out no more than that", async () => {
    const base = { bookingId: t.bookingId, bank: "HDFC Bank", applied: "40 L", feePercent: "0.35" };
    expect(await err(call("loans.save", owner, { ...base, status: "sanctioned" }))).toBe(
      "validation",
    );
    expect(
      await err(
        call("loans.save", owner, {
          ...base,
          status: "disbursing",
          sanctioned: "38 L",
          disbursed: "39 L",
        }),
      ),
    ).toBe("validation");
    expect(
      await err(
        call("loans.save", owner, {
          ...base,
          status: "applied",
          sanctioned: "38 L",
          disbursed: "5 L",
        }),
      ),
    ).toBe("validation");
    expect(
      await err(call("loans.save", owner, { ...base, status: "applied", feePercent: "7" })),
    ).toBe("validation");
    await call("loans.save", owner, {
      ...base,
      status: "disbursing",
      sanctioned: "38 L",
      disbursed: "10 L",
      sanctionValidTill: addDays(today(), 10),
      nextOn: today(),
      nextNote: "Ask for the second tranche demand letter",
    });
    const l = await loan();
    expect(l.sanctionedOn).toBe(today());
    expect(l.appliedOn).toBe(today());
    expect(l.followupDue).toBe(true);
    expect(l.sanctionEnding).toBe(true);
    // 0.35 % of what has been paid out so far.
    expect(l.feeExpectedPaise).toBe(loanFeePaise(10_00_000_00n, 35));
    const [b] = await rows("select loan_amount_paise, loan_status from bookings where id = $1", [
      t.bookingId,
    ]);
    expect(b).toMatchObject({ loan_amount_paise: "380000000", loan_status: "sanctioned" });
  });

  it("keeps the booking's loan fields when the booking form is saved", async () => {
    await call("bookings.update", owner, {
      bookingId: t.bookingId,
      agreementValue: "50 L",
      commissionPercent: "2",
      bookedOn: "2026-10-01",
      loanBank: "Other Bank",
      loanAmount: "1 L",
      loanStatus: "",
    });
    const [b] = await rows("select loan_bank, loan_status from bookings where id = $1", [
      t.bookingId,
    ]);
    expect(b).toMatchObject({ loan_bank: "HDFC Bank", loan_status: "sanctioned" });
  });

  it("ticks documents, adds the bank's own and removes them", async () => {
    await call("loans.checklist", owner, {
      op: "tick",
      bookingId: t.bookingId,
      key: "pan",
      done: true,
    });
    await call("loans.checklist", owner, {
      op: "add",
      bookingId: t.bookingId,
      label: "Employer letter",
    });
    let l = await loan();
    expect(l.docsDone).toBe(1);
    expect(l.docsTotal).toBe(11);
    expect(l.checklist.find((x) => x.key === "pan")?.doneOn).toBe(today());
    const custom = l.checklist.find((x) => x.label === "Employer letter")!;
    expect(
      await err(
        call("loans.checklist", owner, {
          op: "add",
          bookingId: t.bookingId,
          label: "2345 6789 0123",
        }),
      ),
    ).toBe("validation");
    await call("loans.checklist", owner, { op: "remove", bookingId: t.bookingId, key: custom.key });
    l = await loan();
    expect(l.docsTotal).toBe(10);
  });

  it("lets only invoice staff record the referral fee", async () => {
    expect(
      await err(
        call("loans.fee", agent, { bookingId: t.bookingId, receivedOn: today(), amount: "3,500" }),
      ),
    ).toBe("forbidden");
    expect(
      await err(
        call("loans.fee", owner, { bookingId: t.bookingId, receivedOn: today(), amount: "" }),
      ),
    ).toBe("validation");
    await call("loans.fee", owner, {
      bookingId: t.bookingId,
      receivedOn: today(),
      amount: "3,500",
    });
    expect((await loan()).feeReceivedPaise).toBe(3_500_00n);
  });

  it("stays out of reach of agents who can't see the booking", async () => {
    // Out of the owner's team and without the fixture's extra grant, the agent sees only their own.
    await rows("delete from team_members where tenant_id = $1 and user_id = $2", [
      t.tenantId,
      t.agentUserId,
    ]);
    await rows("delete from user_grants where tenant_id = $1 and user_id = $2", [
      t.tenantId,
      t.agentUserId,
    ]);
    agent = (await loadTenantContext(
      t.tenantId,
      { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s2" },
      meta,
    ))!;
    expect(await err(call("loans.forBooking", agent, { bookingId: t.bookingId }))).toBe(
      "not_found",
    );
    expect(
      await err(
        call("loans.save", agent, { bookingId: t.bookingId, status: "applied", bank: "SBI" }),
      ),
    ).toBe("not_found");
    const desk = await call<LoanDeskData>("loans.desk", agent, { show: "open" });
    expect(desk.rows).toHaveLength(0);
  });
});

describe("the loan desk", () => {
  it("lists open files with follow-ups due and the headline numbers", async () => {
    const d = await call<LoanDeskData>("loans.desk", owner, { show: "due" });
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0]!.bank).toBe("HDFC Bank");
    expect(d.kpis.open).toBe(1);
    expect(d.kpis.due).toBe(1);
    expect(d.kpis.awaiting).toBe(28_00_000_00n);
    expect((await call<LoanDeskData>("loans.desk", owner, { show: "done" })).rows).toHaveLength(0);
  });
});

describe("reminders", () => {
  it("remind the booking's owner once for the follow-up day and once for the sanction", async () => {
    const first = await loanNudges(t.tenantId);
    expect(first).toEqual({ followups: 1, sanctions: 1 });
    expect(await loanNudges(t.tenantId)).toEqual({ followups: 0, sanctions: 0 });
    const n = await rows(
      "select user_id, data from notifications where tenant_id = $1 and kind = 'loan_followup'",
      [t.tenantId],
    );
    expect(n).toHaveLength(2);
    expect(n[0]!.user_id).toBe(owner.userId);
    expect((n[0]!.data as Record<string, string>).bookingId).toBe(t.bookingId);
  });
});

describe("closing", () => {
  it("clears follow-ups when a file is closed", async () => {
    await call("loans.save", owner, {
      bookingId: t.bookingId,
      status: "withdrawn",
      bank: "HDFC Bank",
      applied: "40 L",
      closedReason: "Buyer paying from own funds",
      nextOn: today(),
    });
    const l = await loan();
    expect(l.nextOn).toBeNull();
    expect(l.followupDue).toBe(false);
    const [b] = await rows("select loan_status from bookings where id = $1", [t.bookingId]);
    expect(b!.loan_status).toBeNull();
    expect((await call<LoanDeskData>("loans.desk", owner, { show: "closed" })).rows).toHaveLength(
      1,
    );
  });
});
