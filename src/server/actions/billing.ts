"use server";
import { z } from "zod";
import { cancelPlan, payNow } from "@/server/billing";
import { defineAction } from "@/server/ops/define";

/** Pay for the plan (stub: charged now; Razorpay: returns the hosted payment page). */
export const payPlanAction = defineAction({
  name: "billing.pay",
  auth: "tenant",
  permission: "billing.manage",
  // Paying is the way out of read-only.
  allowWhenReadOnly: true,
  input: z.object({}),
  rateLimit: { limit: 10, windowSeconds: 3600 },
  probe: () => ({}),
  handler: ({ tx, ctx, actor }) => payNow(tx, ctx, actor),
});

/** Stop renewing; the firm keeps full use until the paid month ends. */
export const cancelPlanAction = defineAction({
  name: "billing.cancel",
  auth: "tenant",
  permission: "billing.manage",
  allowWhenReadOnly: true,
  input: z.object({ confirm: z.literal("CANCEL") }),
  rateLimit: { limit: 10, windowSeconds: 3600 },
  probe: () => ({ confirm: "CANCEL" as const }),
  handler: async ({ tx, ctx, actor }) => {
    await cancelPlan(tx, ctx, actor);
    return { ok: true };
  },
});
