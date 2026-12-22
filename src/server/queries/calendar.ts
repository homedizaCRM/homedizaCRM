import "server-only";
import { z } from "zod";
import { calendarLinksAllowed, myCalendar } from "@/server/domain/calendar";
import { env } from "@/server/env";
import { defineQuery } from "@/server/ops/define";

/** The caller's own calendar link and options (the link is shown only to its owner). */
export const myCalendarQuery = defineQuery({
  name: "calendar.mine",
  auth: "tenant",
  permission: "visit.read",
  input: z.object({}),
  probe: () => ({}),
  handler: ({ tx, ctx }) => myCalendar(tx, ctx, env().APP_URL),
});
export type MyCalendarData = Awaited<ReturnType<typeof myCalendarQuery.run>>;

/** Whether the firm allows calendar links (Settings). */
export const firmCalendarQuery = defineQuery({
  name: "calendar.firm",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) => ({ on: await calendarLinksAllowed(tx) }),
});
