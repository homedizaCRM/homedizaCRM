/** M34 lead handover: shared constants (client and server). */
export const HANDOVER_KINDS = ["leaving", "leave"] as const;
export type HandoverKind = (typeof HANDOVER_KINDS)[number];

/** one: everything to one person; even: split evenly by current load; project: by the lead's project. */
export const HANDOVER_SPLITS = ["one", "even", "project"] as const;
export type HandoverSplit = (typeof HANDOVER_SPLITS)[number];

export const HANDOVER_STATUSES = ["active", "returned", "done"] as const;
export type HandoverStatus = (typeof HANDOVER_STATUSES)[number];

/** Leave cover can run up to this many days. */
export const MAX_LEAVE_DAYS = 90;
/** Key for leads with no project when splitting by project. */
export const NO_PROJECT = "none";

export type HandoverCounts = { leads: number; tasks: number; visits: number; returned?: number };
