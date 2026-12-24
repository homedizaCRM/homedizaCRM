"use server";
import { z } from "zod";
import {
  addBill,
  copyInput,
  copyRegular,
  deleteExpense,
  expenseInput,
  removeBill,
  saveExpense,
} from "@/server/domain/finance";
import { defineAction } from "@/server/ops/define";

const sample = {
  spentOn: "2026-12-01",
  category: "office",
  amount: "4,500",
} as const;

export const createExpenseAction = defineAction({
  name: "expense.create",
  auth: "tenant",
  permission: "expense.manage",
  input: expenseInput,
  probe: null,
  probeExemptReason:
    "Creates a row in the caller's own firm (tenant from the session); it reads no record by id.",
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => saveExpense(tx, ctx, actor, null, input, new Date()),
});

export const updateExpenseAction = defineAction({
  name: "expense.update",
  auth: "tenant",
  permission: "expense.manage",
  input: expenseInput.extend({ expenseId: z.uuid() }),
  probe: (b) => ({ expenseId: b.expenseId, ...sample }),
  handler: ({ tx, ctx, input, actor }) => {
    const { expenseId, ...rest } = input;
    return saveExpense(tx, ctx, actor, expenseId, rest, new Date());
  },
});

export const deleteExpenseAction = defineAction({
  name: "expense.delete",
  auth: "tenant",
  permission: "expense.manage",
  input: z.object({ expenseId: z.uuid() }),
  probe: (b) => ({ expenseId: b.expenseId }),
  handler: ({ tx, ctx, input, actor }) => deleteExpense(tx, ctx, actor, input.expenseId),
});

export const copyRegularAction = defineAction({
  name: "expense.copyRegular",
  auth: "tenant",
  permission: "expense.manage",
  input: copyInput,
  probe: null,
  probeExemptReason:
    "Copies the caller's own firm's regular costs into a month (tenant from the session); no id is read.",
  rateLimit: { limit: 30, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => copyRegular(tx, ctx, actor, input.month, new Date()),
});

export const addBillAction = defineAction({
  name: "expense.bill.add",
  auth: "tenant",
  permission: "expense.manage",
  input: z.object({ expenseId: z.uuid(), file: z.instanceof(File) }),
  probe: (b) => ({
    expenseId: b.expenseId,
    file: new File([new TextEncoder().encode("%PDF-1.4\n%")], "bill.pdf", {
      type: "application/pdf",
    }),
  }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => addBill(tx, ctx, actor, input),
});

export const removeBillAction = defineAction({
  name: "expense.bill.remove",
  auth: "tenant",
  permission: "expense.manage",
  input: z.object({ attachmentId: z.uuid() }),
  probe: (b) => ({ attachmentId: b.expenseBillId }),
  handler: ({ tx, ctx, input, actor }) => removeBill(tx, ctx, actor, input.attachmentId),
});
