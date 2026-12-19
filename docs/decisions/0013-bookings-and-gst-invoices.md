# 0013: Bookings freeze the brokerage, invoices are numbered per financial year, booked leads are kept

Status: accepted (M7)

## Context

A broker firm earns when a buyer books. It needs to track the sale from token to possession, chase
the buyer's payments to the developer (the developer pays brokerage on milestones), and bill the
developer with a GST-compliant tax invoice. Invoice numbers must be unique and consecutive within a
financial year (Apr–Mar), at most 16 characters. Tax records must be kept for years, even when the
firm's own retention setting would purge an old closed lead.

## Decision

- **The rate is frozen on the booking.** Commission rules (per developer, or per project, each with
  an effective date) only suggest the rate when the booking is recorded. Changing a rule later never
  changes an existing booking; editing the booking does.
- **One schedule, two sides.** `booking_payments` is the buyer's schedule to the developer (for
  reminders and for knowing when brokerage milestones fall due). What the developer pays the firm is
  tracked on invoices (`invoice_payments`, with TDS).
- **Invoices are drafts until issued.** A draft has no number and can be edited or deleted. Issuing
  takes the next number from a per-tenant, per-FY counter row locked `FOR UPDATE`, so concurrent
  issues serialise; a partial unique index backs it up and the app role cannot delete counters. An
  issued invoice is never edited or deleted, only cancelled (its number stays used).
- **GST from the states.** Supplier state (firm settings) = place of supply → CGST + SGST, else IGST.
  SAC 997222, 18 % by default. Issuing a GST invoice requires the firm GSTIN.
- **PDF on the server.** pdf-lib with embedded Poppins (OFL, carries ₹), so the PDF matches the app
  and needs no headless browser on Vercel. Every download is audited.
- **Leads with bookings are not purged by retention.** Bookings reference leads with
  `ON DELETE RESTRICT`, the retention sweep skips such leads, and merges move bookings to the
  surviving lead. A buyer's erasure request anonymises the contact through `data_requests`; the
  booking and invoice rows (amounts, dates, unit) stay, as the law requires for tax records.

## Consequences

- Credit notes for cancelled invoices, e-invoicing (IRN) for firms above the turnover limit and
  milestone-linked brokerage schedules are later work; the tables leave room for them.
- A firm that changes its invoice prefix mid-year keeps one counter for the year, so numbers stay
  consecutive across the change.
