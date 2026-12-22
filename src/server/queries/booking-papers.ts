import "server-only";
import { z } from "zod";
import { listPaperTemplates, papersForBooking } from "@/server/domain/booking-papers";
import { defineQuery } from "@/server/ops/define";

/** A booking's papers, for the booking page. */
export const bookingPapersQuery = defineQuery({
  name: "papers.forBooking",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ bookingId: z.uuid() }),
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: ({ tx, ctx, input }) => papersForBooking(tx, ctx, input.bookingId),
});
export type BookingPapersData = Awaited<ReturnType<typeof bookingPapersQuery.run>>;

/** The firm's paper wording, for Settings. */
export const paperTemplatesQuery = defineQuery({
  name: "papers.templates",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: null,
  probeExemptReason: "Reads only the caller's own firm template rows (tenant from the session).",
  handler: ({ tx }) => listPaperTemplates(tx),
});
export type PaperTemplatesData = Awaited<ReturnType<typeof paperTemplatesQuery.run>>;
