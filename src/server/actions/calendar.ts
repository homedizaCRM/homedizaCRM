"use server";
import { z } from "zod";
import {
  calendarOptionsInput,
  firmCalendarInput,
  makeCalendarLink,
  setCalendarOptions,
  setFirmCalendar,
  stopCalendarLink,
} from "@/server/domain/calendar";
import { env } from "@/server/env";
import { defineAction } from "@/server/ops/define";

const OWN = "Writes only the caller's own calendar link (user and firm from the session).";

/** Make the caller's private calendar link, or a fresh one (the old link stops). */
export const makeCalendarLinkAction = defineAction({
  name: "calendar.make",
  auth: "tenant",
  permission: "visit.read",
  input: z.object({}),
  probe: null,
  probeExemptReason: OWN,
  rateLimit: { limit: 10, windowSeconds: 600 },
  handler: ({ tx, ctx, actor }) => makeCalendarLink(tx, ctx, actor, env().APP_URL),
});

export const calendarOptionsAction = defineAction({
  name: "calendar.options",
  auth: "tenant",
  permission: "visit.read",
  input: calendarOptionsInput,
  probe: null,
  probeExemptReason: OWN,
  handler: ({ tx, ctx, input, actor }) => setCalendarOptions(tx, ctx, actor, input),
});

export const stopCalendarLinkAction = defineAction({
  name: "calendar.stop",
  auth: "tenant",
  permission: "visit.read",
  input: z.object({}),
  probe: null,
  probeExemptReason: OWN,
  handler: ({ tx, ctx, actor }) => stopCalendarLink(tx, ctx, actor),
});

/** The firm's switch; off stops every member's link. */
export const setFirmCalendarAction = defineAction({
  name: "calendar.setFirm",
  auth: "tenant",
  permission: "settings.manage",
  input: firmCalendarInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own firm settings row (tenant from the session).",
  handler: ({ tx, ctx, input, actor }) => setFirmCalendar(tx, ctx.tenantId, actor, input),
});
