import "server-only";
import { z } from "zod";
import { firmSnapshot, quote } from "@/server/billing";
import { ensureSubscription, listInvoices } from "@/server/billing/store";
import { env } from "@/server/env";
import { defineQuery } from "@/server/ops/define";
import { billingState } from "@/lib/billing";

/** Everything Settings → Billing shows: plan, this month's price, and past invoices. */
export const billingOverview = defineQuery({
  name: "billing.overview",
  auth: "tenant",
  permission: "billing.manage",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const sub = await ensureSubscription(tx, ctx.tenantId);
    const snap = await firmSnapshot(tx, ctx.tenantId);
    const q = quote(sub, snap);
    const invoices = await listInvoices(tx);
    return {
      status: sub.status,
      state: billingState(sub),
      trialEndsAt: sub.trialEndsAt,
      paidThrough: sub.currentPeriodEnd,
      provider: env().BILLING_PROVIDER,
      checkoutUrl: sub.checkoutUrl,
      seats: snap.seats,
      pricePerSeatPaise: sub.pricePerSeatPaise,
      quote: q,
      firm: {
        legalName: snap.legalName,
        gstin: snap.gstin,
        stateCode: snap.stateCode,
        address: snap.address,
      },
      invoices: invoices.map((i) => ({
        id: i.id,
        number: i.number,
        status: i.status,
        invoiceDate: i.invoiceDate,
        periodStart: i.periodStart,
        periodEnd: i.periodEnd,
        seats: i.seats,
        totalPaise: i.totalPaise,
      })),
    };
  },
});
