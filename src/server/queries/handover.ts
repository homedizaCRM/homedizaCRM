import "server-only";
import { z } from "zod";
import { handoverPeople, handoverPreview, recentHandovers } from "@/server/domain/handover";
import { defineQuery } from "@/server/ops/define";

/** The Team page's Handover tab: people, the chosen person's preview, and recent handovers. */
export const handoverQuery = defineQuery({
  name: "handover.page",
  auth: "tenant",
  permission: "lead.reassign",
  input: z.object({ fromUserId: z.uuid().optional() }),
  probe: () => ({}),
  handler: async ({ tx, ctx, input }) => ({
    people: await handoverPeople(tx, ctx),
    preview: input.fromUserId ? await handoverPreview(tx, ctx, input.fromUserId) : null,
    recent: await recentHandovers(tx),
  }),
});
export type HandoverPageData = Awaited<ReturnType<typeof handoverQuery.run>>;
