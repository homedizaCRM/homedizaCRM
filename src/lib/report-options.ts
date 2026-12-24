/** The report builder's choices (M8), free of zod so the builder screen can import them cheaply. */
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
