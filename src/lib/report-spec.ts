/**
 * The report builder's spec (M8), shared by the server and the builder form.
 */
import { z } from "zod";
import { LEAD_SOURCES } from "./lead-options";

/** What each report can be grouped by. `custom:<key>` groups by a select or yes/no custom field. */
export const REPORT_DIMS = {
  leads: ["stage", "source", "owner", "month"],
  bookings: ["stage", "project", "developer", "owner", "month"],
  visits: ["status", "project", "agent", "month"],
  tasks: ["status", "kind", "assignee", "month"],
} as const;
export const REPORT_MEASURES = {
  leads: ["count"],
  bookings: ["count", "value", "commission"],
  visits: ["count"],
  tasks: ["count"],
} as const;
export type ReportEntity = keyof typeof REPORT_DIMS;

const isoDate = z.iso.date();
export const reportSpec = z
  .object({
    entity: z.enum(["leads", "bookings", "visits", "tasks"]),
    groupBy: z.union([
      z.enum([
        "stage",
        "source",
        "owner",
        "month",
        "project",
        "developer",
        "status",
        "agent",
        "assignee",
        "kind",
      ]),
      z.string().regex(/^custom:[a-z][a-z0-9_]{1,39}$/),
    ]),
    measure: z.enum(["count", "value", "commission"]).default("count"),
    from: isoDate.optional(),
    to: isoDate.optional(),
    source: z.enum(LEAD_SOURCES).optional(),
    ownerId: z.uuid().optional(),
  })
  .refine(
    (s) =>
      s.groupBy.startsWith("custom:")
        ? s.entity === "leads" || s.entity === "bookings"
        : (REPORT_DIMS[s.entity] as readonly string[]).includes(s.groupBy),
    { message: "That grouping isn't available for this report.", path: ["groupBy"] },
  )
  .refine((s) => (REPORT_MEASURES[s.entity] as readonly string[]).includes(s.measure), {
    message: "That measure isn't available for this report.",
    path: ["measure"],
  })
  .refine((s) => !s.from || !s.to || s.from <= s.to, {
    message: "The start date is after the end date.",
    path: ["from"],
  });
export type ReportSpec = z.output<typeof reportSpec>;
