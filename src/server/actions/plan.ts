"use server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { leads } from "@/server/db/schema";
import { fitForProject } from "@/server/domain/matching";
import { defineAction } from "@/server/ops/define";
import { ForbiddenError } from "@/server/ops/errors";
import { can } from "@/server/policy";
import { shareOptionsFor } from "@/server/queries/followups";

/**
 * Tower map (M13): which free flats of a project suit one lead, for the "Fit a lead" overlay, and
 * what the share dialog needs to send them. The lead must be in the caller's lead scope.
 */
export const leadFitAction = defineAction({
  name: "plan.leadFit",
  readOnly: true,
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ projectId: z.uuid(), leadId: z.uuid() }),
  probe: (b) => ({ projectId: b.projectId, leadId: b.leadId }),
  handler: async ({ tx, ctx, input }) => {
    // Lead scope says whose leads; the role must also be allowed to read leads at all.
    if (!can(ctx, "lead.read")) throw new ForbiddenError();
    const fit = await fitForProject(tx, ctx, input.projectId, input.leadId);
    const canShare = can(ctx, "lead.update");
    const [lead] = await tx
      .select({ contactId: leads.contactId })
      .from(leads)
      .where(eq(leads.id, fit.lead.id));
    const share = canShare && lead ? await shareOptionsFor(tx, ctx, lead.contactId) : null;
    return { ...fit, share };
  },
});

export type LeadFit = Extract<Awaited<ReturnType<typeof leadFitAction>>, { ok: true }>["data"];
