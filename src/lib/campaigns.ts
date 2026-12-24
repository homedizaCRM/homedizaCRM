import { z } from "zod";
import { LEAD_PURPOSES, LEAD_SOURCES } from "./lead-options";

export * from "./campaign-options";

const isoDate = z.iso.date();

/** Who a campaign goes to: lead filters, ANDed together; an empty list means "any". */
export const audienceSchema = z.object({
  view: z.enum(["open", "won", "lost", "all"]).default("open"),
  stageIds: z.array(z.uuid()).max(30).default([]),
  sources: z.array(z.enum(LEAD_SOURCES)).max(LEAD_SOURCES.length).default([]),
  purposes: z.array(z.enum(LEAD_PURPOSES)).max(LEAD_PURPOSES.length).default([]),
  bhk: z.array(z.number().int().min(1).max(10)).max(10).default([]),
  localities: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(30)).max(20).default([]),
  ownerIds: z.array(z.uuid()).max(50).default([]),
  createdFrom: isoDate.nullable().default(null),
  createdTo: isoDate.nullable().default(null),
  /** No activity for at least this many days (to wake up quiet leads). */
  idleDays: z.number().int().min(1).max(365).nullable().default(null),
});
export type Audience = z.output<typeof audienceSchema>;

/** "YYYY-MM" month range check; from ≤ to, at most 24 months. */
export const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month.");
