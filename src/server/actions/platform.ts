"use server";
import { z } from "zod";
import { platformContext } from "@/server/context";
import { signFirmToken } from "@/server/crypto/firm-token";
import { defineAction } from "@/server/ops/define";
import { extendTrial, setComped } from "@/server/platform";

/** A firm reference signed by this server for one platform admin; never a raw tenant id. */
const firm = z.string().min(40).max(120);
// The probe signs a valid token for B's firm, bound to nobody: a non-admin must still be refused.
const NOBODY = "00000000-0000-0000-0000-000000000000";

export const extendTrialAction = defineAction({
  name: "platform.extendTrial",
  auth: "user",
  input: z.object({ firm, days: z.coerce.number().int().min(1).max(60) }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ firm: signFirmToken(NOBODY, b.tenantId), days: 7 }),
  handler: async ({ ctx, input }) => {
    const r = await extendTrial(await platformContext(ctx), input.firm, input.days);
    return { trialEndsAt: r.trialEndsAt.toISOString() };
  },
});

export const setCompedAction = defineAction({
  name: "platform.setComped",
  auth: "user",
  input: z.object({ firm, comped: z.boolean() }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  probe: (b) => ({ firm: signFirmToken(NOBODY, b.tenantId), comped: true }),
  handler: async ({ ctx, input }) =>
    setComped(await platformContext(ctx), input.firm, input.comped),
});
