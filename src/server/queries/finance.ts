import "server-only";
import { z } from "zod";
import { expenseList, profitView } from "@/server/domain/finance";
import { defineQuery } from "@/server/ops/define";
import { storageEnabled } from "@/server/storage";

/** M47: one month's expenses (expense.manage or finance.read, checked by the policy inside). */
export const expenseListQuery = defineQuery({
  name: "finance.expenses",
  auth: "tenant",
  permission: "app.access",
  input: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
  probe: null,
  probeExemptReason:
    "Lists the caller's own firm's expenses for a month (tenant from the session); bills are probed by id.",
  handler: async ({ tx, ctx, input }) => ({
    ...(await expenseList(tx, ctx, input.month, new Date())),
    storage: storageEnabled(),
  }),
});
export type ExpenseListData = Awaited<ReturnType<typeof expenseListQuery.run>>;

/** M47: the firm's profit for a financial year. */
export const profitQuery = defineQuery({
  name: "finance.profit",
  auth: "tenant",
  permission: "finance.read",
  input: z.object({ fy: z.string().max(7).nullable() }),
  probe: null,
  probeExemptReason:
    "Firm-wide totals for the caller's own firm (tenant from the session); it reads no record by id.",
  handler: ({ tx, ctx, input }) => profitView(tx, ctx, input.fy, new Date()),
});
export type ProfitData = Awaited<ReturnType<typeof profitQuery.run>>;
