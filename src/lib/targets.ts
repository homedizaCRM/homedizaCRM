import { z } from "zod";

export * from "./target-options";

/**
 * The firm's incentive plan: a share of the brokerage on each confirmed booking the agent closed
 * (basis points: 10 % = 1000), and an optional bonus for meeting the month's booking-value target.
 */
export const incentivePlan = z.object({
  enabled: z.boolean().default(false),
  shareBps: z.number().int().min(0).max(5000).default(1000),
  bonusPaise: z
    .union([z.bigint(), z.string().regex(/^\d+$/), z.number().int()])
    .transform((v) => String(v))
    .default("0"),
});
export type IncentivePlan = z.output<typeof incentivePlan>;
export const DEFAULT_INCENTIVE_PLAN: IncentivePlan = {
  enabled: false,
  shareBps: 1000,
  bonusPaise: "0",
};
