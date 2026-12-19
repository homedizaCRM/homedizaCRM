"use server";
import { z } from "zod";
import {
  createDataRequest,
  dataRequestInput,
  eraseForRequest,
  resolveDataRequest,
  resolveInput,
} from "@/server/domain/data-requests";
import { defineAction } from "@/server/ops/define";
import { deleteObject } from "@/server/storage";
import { freeText } from "@/lib/validation";

export const createDataRequestAction = defineAction({
  name: "dataRequests.create",
  // DPDP duties continue whatever the plan.
  allowWhenReadOnly: true,
  auth: "tenant",
  permission: "privacy.manage",
  input: dataRequestInput,
  probe: (b) => ({ kind: "access", channel: "email", receivedOn: "2026-04-01", leadId: b.leadId }),
  handler: ({ tx, ctx, input, actor }) => createDataRequest(tx, ctx, actor, input),
});

export const resolveDataRequestAction = defineAction({
  name: "dataRequests.resolve",
  // DPDP duties continue whatever the plan.
  allowWhenReadOnly: true,
  auth: "tenant",
  permission: "privacy.manage",
  input: resolveInput,
  probe: (b) => ({ id: b.dataRequestId, status: "rejected", resolution: "Probe" }),
  handler: ({ tx, ctx, input, actor }) => resolveDataRequest(tx, ctx, actor, input),
});

export const eraseDataRequestAction = defineAction({
  name: "dataRequests.erase",
  // DPDP duties continue whatever the plan.
  allowWhenReadOnly: true,
  auth: "tenant",
  permission: "privacy.manage",
  input: z.object({
    id: z.uuid(),
    /** Typed by the user to confirm; must be ERASE. */
    confirm: z.literal("ERASE", { error: "Type ERASE to confirm." }),
    resolution: freeText(1000).optional(),
  }),
  rateLimit: { limit: 20, windowSeconds: 3600 },
  probe: (b) => ({ id: b.erasureRequestId, confirm: "ERASE" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const r = await eraseForRequest(tx, ctx, actor, input);
    // The person asked for erasure: their stored files go now (as other file deletes do).
    for (const key of r.objects) await deleteObject(ctx.tenantId, key).catch(() => undefined);
    return { id: r.id, counts: r.counts };
  },
});
