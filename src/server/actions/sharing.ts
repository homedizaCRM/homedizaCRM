"use server";
import { z } from "zod";
import {
  addPartnerLink,
  addPartnerLinkInput,
  createInventoryShare,
  createLinkInput,
  decideHoldRequest,
  decideInput,
  partnerHoldInput,
  removePartnerLink,
  requestPartnerHold,
  revokeInventoryShare,
  setShareOptions,
  shareOptionsInput,
} from "@/server/domain/sharing";
import { env } from "@/server/env";
import { defineAction } from "@/server/ops/define";

// ---- Shared live inventory (M18): the sharing firm -------------------------------------------------

export const createInventoryShareAction = defineAction({
  name: "inventoryShares.create",
  auth: "tenant",
  permission: "inventory.share",
  input: createLinkInput,
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ projectId: b.projectId, partnerName: "Probe partner", days: 30 }),
  handler: ({ tx, ctx, input, actor }) =>
    createInventoryShare(tx, ctx, actor, input, env().APP_URL),
});

export const setShareOptionsAction = defineAction({
  name: "inventoryShares.update",
  auth: "tenant",
  permission: "inventory.share",
  input: shareOptionsInput,
  probe: (b) => ({ id: b.inventoryShareId, showPrices: false, allowHolds: false }),
  handler: ({ tx, input, actor }) => setShareOptions(tx, actor, input),
});

export const revokeInventoryShareAction = defineAction({
  name: "inventoryShares.revoke",
  auth: "tenant",
  permission: "inventory.share",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.inventoryShareId }),
  handler: ({ tx, ctx, input, actor }) => revokeInventoryShare(tx, ctx, actor, input.id),
});

export const decideHoldRequestAction = defineAction({
  name: "holdRequests.decide",
  auth: "tenant",
  permission: "inventory.share",
  input: decideInput,
  probe: (b) => [
    { id: b.holdRequestId, approve: true },
    { id: b.holdRequestId, approve: false, reason: "Probe" },
  ],
  handler: ({ tx, ctx, input, actor }) => decideHoldRequest(tx, ctx, actor, input),
});

// ---- The partner firm -----------------------------------------------------------------------------

export const addPartnerLinkAction = defineAction({
  name: "partnerLinks.add",
  auth: "tenant",
  permission: "inventory.share",
  input: addPartnerLinkInput,
  rateLimit: { limit: 20, windowSeconds: 600 },
  // A forged token naming B: it must not reach anything of B.
  probe: (b) => ({ link: `https://crm.example/live/${b.tenantId}.forgedsecretforgedsecret12` }),
  handler: ({ tx, ctx, input, actor }) => addPartnerLink(tx, ctx, actor, input),
});

export const removePartnerLinkAction = defineAction({
  name: "partnerLinks.remove",
  auth: "tenant",
  permission: "inventory.share",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.partnerLinkId }),
  handler: ({ tx, input, actor }) => removePartnerLink(tx, actor, input.id),
});

export const requestPartnerHoldAction = defineAction({
  name: "partnerLinks.requestHold",
  auth: "tenant",
  permission: "inventory.hold",
  input: partnerHoldInput,
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ linkId: b.partnerLinkId, unitId: b.unitId, hours: 24 }),
  handler: ({ tx, ctx, input, actor }) => requestPartnerHold(tx, ctx, actor, input),
});
