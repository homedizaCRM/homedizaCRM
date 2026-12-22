"use server";
import { z } from "zod";
import { dismissPair, mergePair, mergePairInput, scanDuplicates } from "@/server/domain/duplicates";
import { record } from "@/server/audit";
import { defineAction } from "@/server/ops/define";

/** Merge a likely duplicate pair, keeping the chosen lead (all history moves to it). */
export const mergeDuplicateAction = defineAction({
  name: "duplicates.merge",
  auth: "tenant",
  permission: "lead.merge",
  input: mergePairInput,
  probe: (b) => ({ pairId: b.duplicatePairId, keepLeadId: b.leadId }),
  rateLimit: { limit: 120, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => mergePair(tx, ctx, actor, input),
});

/** "Not the same person": the pair never comes back. */
export const dismissDuplicateAction = defineAction({
  name: "duplicates.dismiss",
  auth: "tenant",
  permission: "lead.merge",
  input: z.object({ pairId: z.uuid() }),
  probe: (b) => ({ pairId: b.duplicatePairId }),
  handler: ({ tx, ctx, input, actor }) => dismissPair(tx, ctx, actor, input.pairId),
});

/** Check now instead of waiting for tomorrow's scan. */
export const scanDuplicatesAction = defineAction({
  name: "duplicates.scan",
  auth: "tenant",
  permission: "lead.merge",
  input: z.object({}),
  probe: null,
  probeExemptReason: "Scans only the caller's own firm (tenant from the session, RLS).",
  rateLimit: { limit: 6, windowSeconds: 600 },
  handler: async ({ tx, ctx, actor }) => {
    const r = await scanDuplicates(tx, ctx.tenantId);
    await record(tx, actor, {
      action: "duplicate.scan",
      entityType: "tenant",
      entityId: ctx.tenantId,
      after: r,
    });
    return r;
  },
});
