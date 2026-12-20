"use server";
import {
  createInvoiceForLease,
  createLease,
  endInput,
  endLease,
  leaseInput,
  leaseInvoiceInput,
  remindersInput,
  setRentReminders,
  renewInput,
  renewLease,
} from "@/server/domain/leases";
import { defineAction } from "@/server/ops/define";

// ---- Leases (M11) ----------------------------------------------------------------------------------

export const createLeaseAction = defineAction({
  name: "leases.create",
  auth: "tenant",
  permission: "owner.manage",
  input: leaseInput,
  probe: (b) => ({
    unitId: b.rentalUnitId,
    leadId: b.leadId,
    startOn: "2027-01-01",
    months: 11,
    rent: "25000",
  }),
  handler: ({ tx, ctx, input, actor }) => createLease(tx, ctx, actor, input),
});

export const endLeaseAction = defineAction({
  name: "leases.end",
  auth: "tenant",
  permission: "owner.manage",
  input: endInput,
  probe: (b) => ({ leaseId: b.leaseId, outcome: "ended", endedOn: "2027-01-01" }),
  handler: ({ tx, ctx, input, actor }) => endLease(tx, ctx, actor, input),
});

export const renewLeaseAction = defineAction({
  name: "leases.renew",
  auth: "tenant",
  permission: "owner.manage",
  input: renewInput,
  probe: (b) => ({ leaseId: b.leaseId, months: 11, rent: "26000" }),
  handler: ({ tx, ctx, input, actor }) => renewLease(tx, ctx, actor, input),
});

export const createLeaseInvoiceAction = defineAction({
  name: "invoices.createForLease",
  auth: "tenant",
  permission: "invoice.manage",
  input: leaseInvoiceInput,
  probe: (b) => ({ leaseId: b.leaseId, side: "owner" }),
  handler: ({ tx, ctx, input, actor }) => createInvoiceForLease(tx, ctx, actor, input),
});

export const leaseRemindersAction = defineAction({
  name: "leases.reminders",
  auth: "tenant",
  permission: "owner.manage",
  input: remindersInput,
  probe: (b) => ({ leaseId: b.leaseId, rentReminders: true, rentDueDay: 5 }),
  handler: ({ tx, ctx, input, actor }) => setRentReminders(tx, ctx, actor, input),
});
