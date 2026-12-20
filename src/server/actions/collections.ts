"use server";
import {
  addFollowup,
  followupInput,
  setTdsCertificate,
  tdsCertificateInput,
} from "@/server/domain/collections";
import { defineAction } from "@/server/ops/define";

export const addFollowupAction = defineAction({
  name: "collections.followup",
  auth: "tenant",
  permission: "invoice.manage",
  input: followupInput,
  probe: (b) => ({ invoiceId: b.invoiceId, note: "Probe follow-up note" }),
  handler: ({ tx, ctx, input, actor }) => addFollowup(tx, ctx, actor, input),
});

export const tdsCertificateAction = defineAction({
  name: "collections.tdsCertificate",
  auth: "tenant",
  permission: "invoice.manage",
  input: tdsCertificateInput,
  probe: (b) => [
    { paymentId: b.invoicePaymentId, receivedOn: "2026-10-12" },
    { paymentId: b.invoicePaymentId, receivedOn: null },
  ],
  handler: ({ tx, ctx, input, actor }) => setTdsCertificate(tx, ctx, actor, input),
});
