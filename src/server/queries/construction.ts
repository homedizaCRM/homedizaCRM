import "server-only";
import { z } from "zod";
import { constructionView } from "@/server/domain/construction";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";
import { storageEnabled } from "@/server/storage";

/** M45: a project's construction stages, site updates and the demand rule. */
export const constructionQuery = defineQuery({
  name: "construction.view",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ projectId: z.uuid() }),
  probe: (b) => ({ projectId: b.projectId }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await constructionView(tx, ctx, input.projectId)),
    storage: storageEnabled(),
    can: { manage: can(ctx, "inventory.manage"), settings: can(ctx, "settings.manage") },
  }),
});
export type ConstructionData = Awaited<ReturnType<typeof constructionQuery.run>>;
