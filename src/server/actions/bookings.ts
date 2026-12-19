"use server";
import { z } from "zod";
import {
  bookingInput,
  bookingUpdateInput,
  cancelBooking,
  cancelInput,
  cancelInvoice,
  cancelInvoiceInput,
  commissionRuleInput,
  createBooking,
  createInvoiceForBooking,
  deleteCommissionRule,
  deleteDraft,
  deletePayment,
  invoiceDraftInput,
  invoicePaymentInput,
  issueInput,
  issueInvoice,
  paymentInput,
  receiveInput,
  receivePayment,
  recordInvoicePayment,
  removeReceipt,
  saveCommissionRule,
  saveInvoiceDraft,
  savePayment,
  setBookingStage,
  stageInput,
  updateBooking,
  uploadReceipt,
} from "@/server/domain/bookings";
import { defineAction } from "@/server/ops/define";

// ---- Commission rules ----------------------------------------------------------------------------

export const saveCommissionRuleAction = defineAction({
  name: "commissionRules.save",
  auth: "tenant",
  permission: "booking.manage",
  input: commissionRuleInput,
  probe: (b) => [
    { developerId: b.developerId, percent: "2", effectiveFrom: "2026-04-01" },
    { id: b.commissionRuleId, projectId: b.projectId, percent: "2", effectiveFrom: "2026-04-01" },
  ],
  handler: ({ tx, ctx, input, actor }) => saveCommissionRule(tx, ctx, actor, input),
});

export const deleteCommissionRuleAction = defineAction({
  name: "commissionRules.delete",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ ruleId: z.uuid() }),
  probe: (b) => ({ ruleId: b.commissionRuleId }),
  handler: ({ tx, input, actor }) => deleteCommissionRule(tx, actor, input.ruleId),
});

// ---- Bookings ------------------------------------------------------------------------------------

export const createBookingAction = defineAction({
  name: "bookings.create",
  auth: "tenant",
  permission: "booking.manage",
  input: bookingInput,
  probe: (b) => [
    { leadId: b.leadId, bookedOn: "2026-10-01", agreementValue: "1 Cr" },
    { leadId: b.leadId, unitId: b.unitId, bookedOn: "2026-10-01", agreementValue: "1 Cr" },
    { leadId: b.leadId, projectId: b.projectId, bookedOn: "2026-10-01", agreementValue: "1 Cr" },
  ],
  handler: ({ tx, ctx, input, actor }) => createBooking(tx, ctx, actor, input),
});

export const updateBookingAction = defineAction({
  name: "bookings.update",
  auth: "tenant",
  permission: "booking.manage",
  input: bookingUpdateInput,
  probe: (b) => ({
    bookingId: b.bookingId,
    agreementValue: "1 Cr",
    commissionPercent: "2",
    bookedOn: "2026-10-01",
  }),
  handler: ({ tx, ctx, input, actor }) => updateBooking(tx, ctx, actor, input),
});

export const setBookingStageAction = defineAction({
  name: "bookings.setStage",
  auth: "tenant",
  permission: "booking.manage",
  input: stageInput,
  probe: (b) => ({ bookingId: b.bookingId, stage: "agreement" }),
  handler: ({ tx, ctx, input, actor }) => setBookingStage(tx, ctx, actor, input),
});

export const cancelBookingAction = defineAction({
  name: "bookings.cancel",
  auth: "tenant",
  permission: "booking.manage",
  input: cancelInput,
  probe: (b) => ({ bookingId: b.bookingId, reason: "Probe" }),
  handler: ({ tx, ctx, input, actor }) => cancelBooking(tx, ctx, actor, input),
});

// ---- Buyer payment schedule ----------------------------------------------------------------------

export const savePaymentAction = defineAction({
  name: "bookings.payments.save",
  auth: "tenant",
  permission: "booking.manage",
  input: paymentInput,
  probe: (b) => [
    { bookingId: b.bookingId, label: "Probe", amount: "1 L" },
    { id: b.bookingPaymentId, bookingId: b.bookingId, label: "Probe", amount: "1 L" },
  ],
  handler: ({ tx, ctx, input, actor }) => savePayment(tx, ctx, actor, input),
});

export const receivePaymentAction = defineAction({
  name: "bookings.payments.receive",
  auth: "tenant",
  permission: "booking.manage",
  input: receiveInput,
  probe: (b) => ({
    paymentId: b.bookingPaymentId,
    amount: "1 L",
    receivedOn: "2026-10-02",
    mode: "upi",
  }),
  handler: ({ tx, ctx, input, actor }) => receivePayment(tx, ctx, actor, input),
});

export const deletePaymentAction = defineAction({
  name: "bookings.payments.delete",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ paymentId: z.uuid() }),
  probe: (b) => ({ paymentId: b.bookingPaymentId }),
  handler: ({ tx, ctx, input, actor }) => deletePayment(tx, ctx, actor, input.paymentId),
});

export const uploadReceiptAction = defineAction({
  name: "bookings.receipts.upload",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ paymentId: z.uuid(), file: z.instanceof(File) }),
  probe: (b) => ({
    paymentId: b.bookingPaymentId,
    file: new File([new TextEncoder().encode("%PDF-1.4 probe")], "receipt.pdf", {
      type: "application/pdf",
    }),
  }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => uploadReceipt(tx, ctx, actor, input),
});

export const removeReceiptAction = defineAction({
  name: "bookings.receipts.remove",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({ attachmentId: z.uuid() }),
  probe: (b) => ({ attachmentId: b.receiptId }),
  handler: ({ tx, ctx, input, actor }) => removeReceipt(tx, ctx, actor, input.attachmentId),
});

// ---- Brokerage invoices --------------------------------------------------------------------------

export const createInvoiceAction = defineAction({
  name: "invoices.createForBooking",
  auth: "tenant",
  permission: "invoice.manage",
  input: z.object({ bookingId: z.uuid() }),
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: ({ tx, ctx, input, actor }) => createInvoiceForBooking(tx, ctx, actor, input.bookingId),
});

export const saveInvoiceDraftAction = defineAction({
  name: "invoices.saveDraft",
  auth: "tenant",
  permission: "invoice.manage",
  input: invoiceDraftInput,
  probe: (b) => ({
    invoiceId: b.draftInvoiceId,
    billedName: "Probe Developer",
    billedStateCode: "24",
    placeOfSupply: "24",
    gstBps: 1800,
    sac: "997222",
    lines: [{ description: "Brokerage", amount: "1 L" }],
  }),
  handler: ({ tx, ctx, input, actor }) => saveInvoiceDraft(tx, ctx, actor, input),
});

export const issueInvoiceAction = defineAction({
  name: "invoices.issue",
  auth: "tenant",
  permission: "invoice.manage",
  input: issueInput,
  probe: (b) => ({ invoiceId: b.draftInvoiceId }),
  handler: ({ tx, ctx, input, actor }) => issueInvoice(tx, ctx, actor, input),
});

export const deleteInvoiceDraftAction = defineAction({
  name: "invoices.deleteDraft",
  auth: "tenant",
  permission: "invoice.manage",
  input: z.object({ invoiceId: z.uuid() }),
  probe: (b) => ({ invoiceId: b.draftInvoiceId }),
  handler: ({ tx, ctx, input, actor }) => deleteDraft(tx, ctx, actor, input.invoiceId),
});

export const cancelInvoiceAction = defineAction({
  name: "invoices.cancel",
  auth: "tenant",
  permission: "invoice.manage",
  input: cancelInvoiceInput,
  probe: (b) => ({ invoiceId: b.invoiceId, reason: "Probe" }),
  handler: ({ tx, ctx, input, actor }) => cancelInvoice(tx, ctx, actor, input),
});

export const recordInvoicePaymentAction = defineAction({
  name: "invoices.recordPayment",
  auth: "tenant",
  permission: "invoice.manage",
  input: invoicePaymentInput,
  probe: (b) => ({
    invoiceId: b.invoiceId,
    receivedOn: "2026-10-10",
    amount: "10000",
    mode: "neft",
  }),
  handler: ({ tx, ctx, input, actor }) => recordInvoicePayment(tx, ctx, actor, input),
});
