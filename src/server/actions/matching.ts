"use server";
import { z } from "zod";
import { createShare, createShareInput, revokeShare } from "@/server/domain/matching";
import { env } from "@/server/env";
import { scheduleMessage } from "@/server/jobs/messages";
import { defineAction } from "@/server/ops/define";
import { ForbiddenError } from "@/server/ops/errors";
import { can } from "@/server/policy";

export const createShareAction = defineAction({
  name: "shares.create",
  auth: "tenant",
  permission: "lead.update",
  input: createShareInput,
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ leadId: b.leadId, unitIds: [b.unitId], days: 7 }),
  handler: async ({ tx, ctx, input, actor }) => {
    if (!can(ctx, "inventory.read")) throw new ForbiddenError();
    const r = await createShare(tx, ctx, actor, input, env().APP_URL);
    if (r.messageId) await scheduleMessage(ctx.tenantId, r.messageId);
    return { id: r.id, url: r.url, expiresAt: r.expiresAt.toISOString(), sent: !!r.messageId };
  },
});

export const revokeShareAction = defineAction({
  name: "shares.revoke",
  auth: "tenant",
  permission: "lead.update",
  input: z.object({ shareId: z.uuid() }),
  probe: (b) => ({ shareId: b.shareId }),
  handler: ({ tx, ctx, input, actor }) => revokeShare(tx, ctx, actor, input.shareId),
});
