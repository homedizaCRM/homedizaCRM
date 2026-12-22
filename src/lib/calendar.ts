/**
 * M33 calendar sync: shared constants (client and server).
 * "private" calendars show no buyer names and no task titles (only the kind of task and the
 * project); "names" adds the buyer's first name and the task's title.
 */
export const CALENDAR_DETAILS = ["private", "names"] as const;
export type CalendarDetails = (typeof CALENDAR_DETAILS)[number];

/** How far back and ahead the feed reaches. */
export const CALENDAR_PAST_DAYS = 30;
export const CALENDAR_AHEAD_DAYS = 120;
/** Reminder before a site visit, in minutes. */
export const VISIT_ALARM_MINUTES = 30;
/** Tasks show as short events at their due time. */
export const TASK_MINUTES = 15;
