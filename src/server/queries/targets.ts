import "server-only";
import { z } from "zod";
import { incentiveRows, planOf, teamBoard } from "@/server/domain/targets";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** The Team page: targets and progress for a month, in the caller's target scope. */
export const teamBoardQuery = defineQuery({
  name: "targets.board",
  auth: "tenant",
  permission: "target.read",
  input: z.object({ month }),
  probe: () => ({ month: "2026-12" }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await teamBoard(tx, ctx, input.month)),
    can: {
      setTargets: can(ctx, "target.manage"),
      incentives: can(ctx, "incentive.manage"),
    },
  }),
});
export type TeamBoardData = Awaited<ReturnType<typeof teamBoardQuery.run>>;

/** A month's incentives: everyone's for incentive staff, one's own for everyone else. */
export const incentivesQuery = defineQuery({
  name: "incentives.list",
  auth: "tenant",
  permission: "target.read",
  input: z.object({ month }),
  probe: () => ({ month: "2026-12" }),
  handler: async ({ tx, ctx, input }) => {
    const manage = can(ctx, "incentive.manage");
    return {
      rows: await incentiveRows(tx, ctx, input.month),
      plan: await planOf(tx),
      can: { manage },
      me: ctx.userId,
    };
  },
});
export type IncentivesData = Awaited<ReturnType<typeof incentivesQuery.run>>;
