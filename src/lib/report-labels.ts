/**
 * Labels for report rows, shared by the screen and the CSV export so both read the same.
 * `t` is a next-intl translator rooted at the app's messages (keys like "leads.sources.portal").
 */
export type ReportDim =
  | "stage"
  | "source"
  | "name"
  | "month"
  | "bookingStage"
  | "visitStatus"
  | "taskStatus"
  | "taskKind"
  | "custom";

type T = (key: string) => string;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-04" → "Apr 2026". */
export function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return key;
  return `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

export function reportRowLabel(
  row: { key: string; label: string | null },
  dim: ReportDim,
  t: T,
): string {
  if (!row.key) return t("reports.blank");
  switch (dim) {
    case "stage":
    case "name":
      return row.label ?? t("reports.unassigned");
    case "source":
      return t(`leads.sources.${row.key}`);
    case "month":
      return monthLabel(row.key);
    case "bookingStage":
      return t(`bookings.stage.${row.key}`);
    case "visitStatus":
      return t(`visits.status.${row.key}`);
    case "taskStatus":
      return t(`reports.taskStatus.${row.key}`);
    case "taskKind":
      return t(`followups.tasks.kinds.${row.key}`);
    case "custom":
      return row.key === "true"
        ? t("reports.yes")
        : row.key === "false"
          ? t("reports.no")
          : row.key;
  }
}
