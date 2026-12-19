"use client";
import { StageStepper } from "@/components/bookings/booking-detail";
import {
  BOOKING_STAGES,
  BookingStageChip,
  InvoiceStatusChip,
  type InvoiceStatus,
} from "@/components/bookings/chips";
import { InvoiceTotals } from "@/components/bookings/invoice-view";

const INVOICE: InvoiceStatus[] = ["draft", "issued", "part_paid", "paid", "cancelled"];

/** Bookings and invoice components (M7) for the /design page. Sample data is fictional. */
export function BookingSamples() {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {[...BOOKING_STAGES, "cancelled" as const].map((s) => (
            <BookingStageChip key={s} stage={s} />
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {INVOICE.map((s) => (
            <InvoiceStatusChip key={s} status={s} />
          ))}
          <InvoiceStatusChip status="issued" overdue />
        </div>
        <StageStepper
          bookingId="00000000-0000-0000-0000-000000000000"
          stage="loan"
          canManage={false}
        />
      </div>
      <InvoiceTotals
        taxable={2_40_000_00n}
        cgst={21_600_00n}
        sgst={21_600_00n}
        igst={0n}
        total={2_83_200_00n}
        gstBps={1800}
      />
    </div>
  );
}
