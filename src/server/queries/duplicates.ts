import "server-only";
import { z } from "zod";
import { duplicateCount, duplicateList } from "@/server/domain/duplicates";
import { defineQuery } from "@/server/ops/define";

/** Likely duplicates the caller can see both sides of. */
export const duplicatesQuery = defineQuery({
  name: "duplicates.list",
  auth: "tenant",
  permission: "lead.merge",
  input: z.object({}),
  probe: () => ({}),
  handler: ({ tx, ctx }) => duplicateList(tx, ctx),
});
export type DuplicatesData = Awaited<ReturnType<typeof duplicatesQuery.run>>;

export const duplicateCountQuery = defineQuery({
  name: "duplicates.count",
  auth: "tenant",
  permission: "lead.merge",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => ({ n: await duplicateCount(tx, ctx) }),
});
