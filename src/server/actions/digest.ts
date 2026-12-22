"use server";
import { firmDigestInput, myDigestInput, setFirmDigest, setMyDigest } from "@/server/domain/digest";
import { defineAction } from "@/server/ops/define";

/** A member switches their own morning email on or off. */
export const setMyDigestAction = defineAction({
  name: "digest.setMine",
  auth: "tenant",
  permission: "app.access",
  input: myDigestInput,
  probe: null,
  probeExemptReason:
    "Writes only the caller's own membership row (user and firm from the session).",
  handler: ({ tx, ctx, input, actor }) => setMyDigest(tx, ctx, actor, input),
});

/** The firm's switch for everyone's morning email. */
export const setFirmDigestAction = defineAction({
  name: "digest.setFirm",
  auth: "tenant",
  permission: "settings.manage",
  input: firmDigestInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own firm settings row (tenant from the session).",
  handler: ({ tx, ctx, input, actor }) => setFirmDigest(tx, ctx.tenantId, actor, input),
});
