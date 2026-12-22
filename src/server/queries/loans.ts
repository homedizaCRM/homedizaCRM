import "server-only";
import { z } from "zod";
import { deskInput, loanDesk, loanForBooking } from "@/server/domain/loans";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** Bookings → Loans: every loan file on bookings the subject can see. */
export const loanDeskQuery = defineQuery({
  name: "loans.desk",
  auth: "tenant",
  permission: "booking.read",
  input: deskInput,
  probe: () => ({ show: "open" }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await loanDesk(tx, ctx, input)),
    can: { manage: can(ctx, "loan.manage") },
  }),
});
export type LoanDeskData = Awaited<ReturnType<typeof loanDeskQuery.run>>;

/** The loan file on one booking, for the booking page. */
export const bookingLoanQuery = defineQuery({
  name: "loans.forBooking",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ bookingId: z.uuid() }),
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: async ({ tx, ctx, input }) => ({
    loan: await loanForBooking(tx, ctx, input.bookingId),
    can: { manage: can(ctx, "loan.manage"), fee: can(ctx, "invoice.manage") },
  }),
});
export type BookingLoanData = Awaited<ReturnType<typeof bookingLoanQuery.run>>;
