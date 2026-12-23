import "server-only";
import { z } from "zod";
import { eoiBoard, leadEois } from "@/server/domain/eoi";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** M43: a project's EOI tab: window, numbers, queue (in scope) and free flats to allot. */
export const eoiBoardQuery = defineQuery({
  name: "eoi.board",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ projectId: z.uuid() }),
  probe: (b) => ({ projectId: b.projectId }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await eoiBoard(tx, ctx, input.projectId)),
    can: {
      record: can(ctx, "eoi.manage"),
      allot: can(ctx, "booking.manage"),
      settings: can(ctx, "inventory.manage"),
    },
  }),
});
export type EoiBoardData = Awaited<ReturnType<typeof eoiBoardQuery.run>>;

/** M43: a lead's EOIs and the projects taking EOIs now. */
export const leadEoisQuery = defineQuery({
  name: "eoi.forLead",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await leadEois(tx, ctx, input.leadId)),
    can: { record: can(ctx, "eoi.manage"), allot: can(ctx, "booking.manage") },
  }),
});
export type LeadEoisData = Awaited<ReturnType<typeof leadEoisQuery.run>>;
