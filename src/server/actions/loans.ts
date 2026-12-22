"use server";
import {
  checklistInput,
  deleteLoan,
  feeInput,
  loanDeleteInput,
  loanInput,
  saveLoan,
  setLoanFee,
  updateChecklist,
} from "@/server/domain/loans";
import { defineAction } from "@/server/ops/define";

export const saveLoanAction = defineAction({
  name: "loans.save",
  auth: "tenant",
  permission: "loan.manage",
  input: loanInput,
  probe: (b) => ({ bookingId: b.bookingId, status: "applied", bank: "Probe Bank" }),
  handler: ({ tx, ctx, input, actor }) => saveLoan(tx, ctx, actor, input),
});

export const loanChecklistAction = defineAction({
  name: "loans.checklist",
  auth: "tenant",
  permission: "loan.manage",
  input: checklistInput,
  probe: (b) => ({ op: "tick", bookingId: b.bookingId, key: "pan", done: true }),
  handler: ({ tx, ctx, input, actor }) => updateChecklist(tx, ctx, actor, input),
});

export const loanFeeAction = defineAction({
  name: "loans.fee",
  auth: "tenant",
  permission: "invoice.manage",
  input: feeInput,
  probe: (b) => ({ bookingId: b.bookingId, receivedOn: "2026-12-10", amount: "15,000" }),
  handler: ({ tx, ctx, input, actor }) => setLoanFee(tx, ctx, actor, input),
});

export const deleteLoanAction = defineAction({
  name: "loans.delete",
  auth: "tenant",
  permission: "loan.manage",
  input: loanDeleteInput,
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: ({ tx, ctx, input, actor }) => deleteLoan(tx, ctx, actor, input),
});
