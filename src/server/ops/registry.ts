import type { z } from "zod";
import type { TenantContext, UserContext } from "@/server/context";
import type { Permission } from "@/server/policy";

export type OpKind = "action" | "query" | "route";
export type OpAuth = "tenant" | "user" | "public";

/** Fixture ids handed to probes by the isolation test (all belong to the *other* tenant, B). */
export type IsolationFixture = {
  tenantId: string;
  ownerUserId: string;
  ownerSessionId: string;
  agentUserId: string;
  membershipId: string;
  teamId: string;
  inviteId: string;
  inviteToken: string;
  developerId: string;
  projectId: string;
  noticeId: string;
  auditEventId: string;
  pipelineId: string;
  stageId: string;
  contactId: string;
  leadId: string;
  /** A second lead (own contact) so merge probes have two of B's leads. */
  leadId2: string;
  noteId: string;
  attachmentId: string;
  consentId: string;
  importId: string;
  sourceId: string;
  inboundId: string;
  ruleId: string;
  notificationId: string;
  taskId: string;
  visitId: string;
  templateId: string;
  messageId: string;
  callId: string;
  smartListId: string;
  towerId: string;
  unitId: string;
  /** M11: a property owner (contact with owner_since) and their rental listing. */
  ownerContactId: string;
  rentalUnitId: string;
  leaseId: string;
  /** M15: a developer mandate on the project. */
  mandateId: string;
  /** M16: an enabled workflow with a waiting run on the lead. */
  workflowId: string;
  /** M18: a live link to the project, a hold request through it, and a saved partner link. */
  inventoryShareId: string;
  inventoryShareToken: string;
  holdRequestId: string;
  partnerLinkId: string;
  /** M19: a channel partner member, their registration of the lead and the booking's payout. */
  channelPartnerUserId: string;
  channelRegistrationId: string;
  channelPayoutId: string;
  /** M20: the buyer page link on B's booking, and its secret token. */
  buyerLinkId: string;
  buyerLinkToken: string;
  priceSheetId: string;
  mediaId: string;
  shareId: string;
  /** The secret share URL token of tenant B. */
  shareToken: string;
  bookingId: string;
  bookingPaymentId: string;
  /** A receipt file on B's buyer payment. */
  receiptId: string;
  /** The file in B's lead custom field "probe_file". */
  customFileId: string;
  commissionRuleId: string;
  invoiceId: string;
  /** M10: a Homediza invoice issued to tenant B. */
  billingInvoiceId: string;
  /** A draft invoice of tenant B (issue/delete probes). */
  draftInvoiceId: string;
  invoiceLineId: string;
  invoicePaymentId: string;
  /** M23: a pending incentive on B's booking for B's agent. */
  incentiveId: string;
  /** M24: a draft campaign of tenant B, and a month's ad spend line. */
  campaignId: string;
  adSpendId: string;
  quoteId: string;
  /** M28: a sent booking form on B's booking. */
  paperId: string;
  /** M29: B's lead has a WhatsApp chat with an unread buyer message. */
  waThreadId: string;
  /** M30: a live portal listing on B's rental home, its photo and a portal feed. */
  portalListingId: string;
  listingPhotoId: string;
  listingFeedId: string;
  /** M32: B's owner's morning digest row. */
  dailyDigestId: string;
  calendarFeedId: string;
  handoverId: string;
  duplicatePairId: string;
  winbackId: string;
  /** M37: a price alert on the project, sent to the lead. */
  priceAlertId: string;
  referrerId: string;
  referralCode: string;
  referredLeadId: string;
  referralRewardId: string;
  /** M42: an open snag on B's booking. */
  snagId: string;
  /** M43: an active pre-launch EOI on B's lead for B's project. */
  eoiId: string;
  /** M45: a construction stage, a site update and its photo of B's project. */
  constructionStageId: string;
  constructionUpdateId: string;
  constructionPhotoId: string;
  /** M47: an expense of B's firm and its bill. */
  expenseId: string;
  expenseBillId: string;
  /** M46: B's resale flat with a live offer, and a second one with an accepted offer and a deal. */
  resaleUnitId: string;
  resaleOfferId: string;
  resaleAcceptedOfferId: string;
  resaleDealId: string;
  customFieldId: string;
  savedReportId: string;
  /** An open access request about B's contact. */
  dataRequestId: string;
  /** An open erasure request about B's contact (the erase probe must not touch it). */
  erasureRequestId: string;
};

/** Returns input(s) aimed at the other tenant. The isolation test checks they pass validation. */
export type Probe<_I = unknown> = (other: IsolationFixture) => unknown;

export type RegisteredOp = {
  name: string;
  kind: OpKind;
  auth: OpAuth;
  permission: Permission | null;
  input: z.ZodType;
  /** Builds inputs aimed at the other tenant. null only with a documented exemption. */
  probe: Probe<unknown> | null;
  probeExemptReason?: string;
  invoke: (ctx: TenantContext | UserContext | null, input: unknown) => Promise<unknown>;
};

const g = globalThis as unknown as { __hdzOps?: Map<string, RegisteredOp> };
export const registry: Map<string, RegisteredOp> = (g.__hdzOps ??= new Map());

export function register(op: RegisteredOp) {
  const existing = registry.get(op.name);
  if (existing && existing.kind !== op.kind)
    throw new Error(`Duplicate operation name: ${op.name}`);
  registry.set(op.name, op);
}
