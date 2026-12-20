import "server-only";
import { z } from "zod";
import { collectionsView, followupsFor } from "@/server/domain/collections";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** The Collections tab: what payers owe, by age, what is not billed yet, and TDS. */
export const collectionsQuery = defineQuery({
  name: "collections.view",
  auth: "tenant",
  permission: "invoice.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => ({
    ...(await collectionsView(tx, ctx)),
    can: {
      manage: can(ctx, "invoice.manage"),
      export: can(ctx, "export.run"),
      raise: can(ctx, "booking.manage"),
    },
  }),
});
export type CollectionsData = Awaited<ReturnType<typeof collectionsQuery.run>>;

/** Follow-up notes on one invoice, for invoice staff. */
export const invoiceFollowupsQuery = defineQuery({
  name: "collections.followups",
  auth: "tenant",
  permission: "invoice.read",
  input: z.object({ invoiceId: z.uuid() }),
  probe: (b) => ({ invoiceId: b.invoiceId }),
  handler: async ({ tx, ctx, input }) => ({
    rows: await followupsFor(tx, ctx, input.invoiceId),
    can: { manage: can(ctx, "invoice.manage") },
  }),
});
export type InvoiceFollowupsData = Awaited<ReturnType<typeof invoiceFollowupsQuery.run>>;
