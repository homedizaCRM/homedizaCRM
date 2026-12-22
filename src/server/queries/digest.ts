import "server-only";
import { z } from "zod";
import { myDigest } from "@/server/domain/digest";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** Today: the caller's morning digest (their own scope), their email switch and the preview. */
export const myDigestQuery = defineQuery({
  name: "digest.mine",
  auth: "tenant",
  permission: "app.access",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => ({
    ...(await myDigest(tx, ctx)),
    canFirm: can(ctx, "settings.manage"),
  }),
});
export type MyDigestData = Awaited<ReturnType<typeof myDigestQuery.run>>;
