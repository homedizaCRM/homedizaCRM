import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { auth } from "@/server/auth";
import { loadTenantContext, type TenantContext, type UserContext } from "@/server/context";
import { blindIndex, emailHash, encryptField } from "@/server/crypto";
import { authDb, withTenant } from "@/server/db/client";
import {
  buyerPortalCodes,
  paymentReminders,
  invoiceFollowups,
  salesTargets,
  incentives,
  campaigns,
  campaignRecipients,
  loanCases,
  quotes,
  leadScores,
  bookingPapers,
  paperTemplates,
  adSpends,
  buyerPortalLinks,
  buyerPortalSessions,
  inboundLeads,
  inboundSources,
  notifications,
  routingRules,
  tasks,
  siteVisits,
  messageTemplates,
  messages,
  calls,
  towers,
  units,
  leases,
  mandates,
  workflowRuns,
  workflows,
  inventoryShares,
  partnerHoldRequests,
  partnerLinks,
  channelPartnerPayouts,
  channelPartnerProfiles,
  channelPartnerRegistrations,
  priceSheets,
  projectMedia,
  smartLists,
  activities,
  attachments,
  authSessions,
  consents,
  contacts,
  developers,
  leadImportRows,
  leadImports,
  leadMerges,
  leadProjects,
  leads,
  notes,
  invites,
  memberships,
  projects,
  roleGrants,
  teamMembers,
  teams,
  userGrants,
  shareLinks,
  bookings,
  bookingPayments,
  commissionRules,
  invoices,
  invoiceLines,
  invoiceCounters,
  customFieldDefs,
  savedReports,
  dataRequests,
  invoicePayments,
  waThreads,
  portalListings,
  listingPhotos,
  listingFeeds,
  dailyDigests,
  calendarFeeds,
  handovers,
  handoverMoves,
  duplicatePairs,
  winbacks,
  priceAlerts,
  referralRewards,
  possessions,
  snagItems,
  eois,
  callQueueSkips,
  constructionStages,
  constructionUpdates,
  resaleDeals,
  resaleOffers,
  expenses,
  referrals,
  referrers,
  priceAlertRecipients,
  unitPriceEvents,
} from "@/server/db/schema";
import { THREAD_PREVIEW } from "@/server/domain/wa-threads";
import { FEED_PHONE, FEED_TOKEN } from "@/server/domain/portal-listings";
import { CALENDAR_TOKEN } from "@/server/domain/calendar";
import { ensureSubscription, insertInvoice } from "@/server/billing/store";
import { ensureDefaultPipeline } from "@/server/domain/leads";
import { INBOUND_PAYLOAD, newSourceToken, SOURCE_TOKEN, tokenHash } from "@/server/domain/inbound";
import { MESSAGE_BODY, PICKUP_ADDRESS } from "@/server/domain/followups";
import { newShareToken } from "@/server/domain/matching";
import { PARTNER_TOKEN, SHARE_TOKEN, liveHash, partnerHash } from "@/server/domain/sharing";
import { createTenantWithOwner, encryptMemberEmail } from "@/server/domain/tenancy";
import type { IsolationFixture } from "@/server/ops/registry";
import { PAPER_FIELDS, type PaperValues } from "@/lib/booking-papers";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin, TEST_PASSWORD } from "../helpers";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "isolation" };

export async function signUp(email: string, name: string) {
  const res = await auth().api.signUpEmail({ body: { email, name, password: TEST_PASSWORD } });
  if (!res.token) throw new Error("sign-up did not start a session");
  const s = (
    await authDb()
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(eq(authSessions.token, res.token))
      .limit(1)
  )[0]!;
  return { userId: res.user.id, sessionId: s.id, email: res.user.email };
}

export type TenantWorld = IsolationFixture & {
  sourceToken: string;
  marker: string;
  ownerEmail: string;
  ownerCtx: TenantContext;
  ownerUserCtx: UserContext;
};

/** A complete tenant with a row in every tenant table. `marker` appears in all its names. */
export async function buildTenant(marker: string): Promise<TenantWorld> {
  const stamp = `${Date.now()}${randomBytes(2).toString("hex")}`;
  const owner = await signUp(
    `${marker.toLowerCase()}.owner.${stamp}@example.com`,
    `${marker} Owner`,
  );
  const agent = await signUp(
    `${marker.toLowerCase()}.agent.${stamp}@example.com`,
    `${marker} Agent`,
  );
  const partner = await signUp(
    `${marker.toLowerCase()}.partner.${stamp}@example.com`,
    `${marker} Channel Partner`,
  );
  const { tenantId } = await createTenantWithOwner({
    name: `${marker} Homes`,
    city: "Ahmedabad",
    owner,
    meta: { ...meta, sessionId: owner.sessionId },
  });

  const inviteSecret = randomBytes(32).toString("base64url");
  const ids = await withTenant({ tenantId, userId: owner.userId }, async (tx) => {
    const membershipId = uuidv7();
    await tx.insert(memberships).values({
      id: membershipId,
      tenantId,
      userId: agent.userId,
      role: "sales_agent",
      emailEnc: await encryptMemberEmail(tx, tenantId, agent.email),
    });
    // M19: an outside channel partner with a profile.
    await tx.insert(memberships).values({
      id: uuidv7(),
      tenantId,
      userId: partner.userId,
      role: "channel_partner",
      emailEnc: await encryptMemberEmail(tx, tenantId, partner.email),
    });
    await tx.insert(channelPartnerProfiles).values({
      tenantId,
      userId: partner.userId,
      firmName: `${marker} Channel Firm`,
      reraNumber: "AG/GJ/AHMEDABAD/0001",
      payoutBps: 100,
    });
    const teamId = uuidv7();
    await tx
      .insert(teams)
      .values({ id: teamId, tenantId, name: `${marker} Team`, managerUserId: owner.userId });
    await tx.insert(teamMembers).values({ tenantId, teamId, userId: agent.userId });
    const inviteId = uuidv7();
    const invitee = `${marker.toLowerCase()}.invitee.${stamp}@example.com`;
    await tx.insert(invites).values({
      id: inviteId,
      tenantId,
      emailEnc: await encryptField(tx, tenantId, { table: "invites", column: "email" }, invitee),
      emailHash: emailHash(tenantId, invitee),
      role: "telecaller",
      tokenHash: createHash("sha256").update(inviteSecret).digest("hex"),
      invitedBy: owner.userId,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const developerId = uuidv7();
    await tx.insert(developers).values({ id: developerId, tenantId, name: `${marker} Developers` });
    const projectId = uuidv7();
    await tx.insert(projects).values({
      id: projectId,
      tenantId,
      developerId,
      name: `${marker} Heights`,
      locality: `${marker}nagar`,
      bhkOptions: [2, 3],
    });
    // role_grants / user_grants rows so those tables are covered too
    await tx
      .insert(roleGrants)
      .values({ tenantId, role: "telecaller", permission: "report.read", granted: true });
    await tx
      .insert(userGrants)
      .values({ tenantId, userId: agent.userId, permission: "lead.read.all" });
    // CRM core (M2): one row in every table.
    const pipeline = await ensureDefaultPipeline(tx, tenantId);
    const stageId = pipeline.stages[0]!.id;
    const phone = `+9199${stamp.slice(-8).replace(/\D/g, "7").padStart(8, "7")}`;
    const mkContact = async (name: string, p: string) => {
      const id = uuidv7();
      await tx.insert(contacts).values({
        id,
        tenantId,
        name,
        phoneEnc: await encryptField(tx, tenantId, { table: "contacts", column: "phone" }, p),
        phoneHash: blindIndex(tenantId, "phone", p),
        createdBy: owner.userId,
      });
      return id;
    };
    const contactId = await mkContact(`${marker} Buyer`, phone);
    const contactId2 = await mkContact(`${marker} Second Buyer`, phone.replace(/\d$/, "1"));
    const mkLead = async (cid: string) => {
      const id = uuidv7();
      await tx.insert(leads).values({
        id,
        tenantId,
        contactId: cid,
        pipelineId: pipeline.id,
        stageId,
        ownerId: agent.userId,
        createdBy: owner.userId,
        source: "walk_in",
        tags: [marker.toLowerCase()],
        localities: [`${marker}nagar`],
      });
      return id;
    };
    const leadId = await mkLead(contactId);
    const leadId2 = await mkLead(contactId2);
    await tx.insert(leadProjects).values({ tenantId, leadId, projectId });
    const noteId = uuidv7();
    await tx
      .insert(notes)
      .values({ id: noteId, tenantId, leadId, authorId: owner.userId, body: `${marker} note` });
    const attachmentId = uuidv7();
    await tx.insert(attachments).values({
      id: attachmentId,
      tenantId,
      entityType: "lead",
      entityId: leadId,
      kind: "document",
      fileNameEnc: await encryptField(
        tx,
        tenantId,
        { table: "attachments", column: "file_name" },
        `${marker}.pdf`,
      ),
      contentType: "application/pdf",
      sizeBytes: 10,
      storageKey: `tenant/${tenantId}/docs/${uuidv7()}`,
      uploadedBy: owner.userId,
    });
    await tx.insert(activities).values({
      id: uuidv7(),
      tenantId,
      leadId,
      actorUserId: owner.userId,
      kind: "created",
    });
    await tx.insert(leadMerges).values({
      id: uuidv7(),
      tenantId,
      survivorLeadId: leadId,
      mergedLeadId: leadId2,
      survivorContactId: contactId,
      mergedContactId: contactId2,
      mergedBy: owner.userId,
    });
    const consentId = uuidv7();
    await tx.insert(consents).values({
      id: consentId,
      tenantId,
      contactId,
      purpose: "servicing",
      source: "walk_in",
      recordedBy: owner.userId,
    });
    const importId = uuidv7();
    await tx.insert(leadImports).values({
      id: importId,
      tenantId,
      createdBy: owner.userId,
      fileName: `${marker}.csv`,
      status: "previewed",
      headers: ["Name", "Phone"],
      mapping: { name: 0, phone: 1 },
      defaults: {
        ownerId: null,
        stageId,
        source: "other",
        consentSource: "import",
        consentPurposes: ["servicing"],
        duplicateMode: "skip",
      },
      totalRows: 1,
    });
    await tx.insert(leadImportRows).values({
      id: uuidv7(),
      tenantId,
      importId,
      rowNumber: 2,
      status: "new",
      dataEnc: await encryptField(
        tx,
        tenantId,
        { table: "lead_import_rows", column: "data" },
        JSON.stringify([`${marker} Imported`, "9000000003"]),
      ),
    });
    const sourceToken = newSourceToken(tenantId);
    const sourceId = uuidv7();
    await tx.insert(inboundSources).values({
      id: sourceId,
      tenantId,
      channel: "web_form",
      name: `${marker} Website`,
      tokenEnc: await encryptField(tx, tenantId, SOURCE_TOKEN, sourceToken),
      tokenHash: tokenHash(tenantId, sourceToken),
      projectId,
      form: {
        title: `${marker} form`,
        intro: null,
        askEmail: true,
        askBudget: false,
        askMessage: true,
        thanks: null,
      },
      createdBy: owner.userId,
    });
    const inboundId = uuidv7();
    await tx.insert(inboundLeads).values({
      id: inboundId,
      tenantId,
      sourceId,
      channel: "web_form",
      status: "failed",
      error: "internal",
      leadId,
      payloadEnc: await encryptField(
        tx,
        tenantId,
        INBOUND_PAYLOAD,
        JSON.stringify({ body: { name: `${marker} Inbound`, phone: "9000000004" } }),
      ),
    });
    const ruleId = uuidv7();
    await tx.insert(routingRules).values({
      id: ruleId,
      tenantId,
      name: `${marker} rule`,
      position: 0,
      match: { sourceIds: [sourceId] },
      assigneeIds: [agent.userId],
      teamId,
    });
    const notificationId = uuidv7();
    await tx.insert(notifications).values({
      id: notificationId,
      tenantId,
      userId: owner.userId,
      kind: "lead_assigned",
      leadId,
    });
    const taskId = uuidv7();
    await tx.insert(tasks).values({
      id: taskId,
      tenantId,
      leadId,
      assigneeId: owner.userId,
      title: `${marker} call back`,
      dueAt: new Date("2030-01-01T05:00:00Z"),
    });
    const visitId = uuidv7();
    await tx.insert(siteVisits).values({
      id: visitId,
      tenantId,
      leadId,
      projectId,
      agentId: owner.userId,
      scheduledAt: new Date("2030-01-02T05:00:00Z"),
      pickup: true,
      pickupAddressEnc: await encryptField(tx, tenantId, PICKUP_ADDRESS, `${marker} Bopal pickup`),
    });
    const templateId = uuidv7();
    await tx.insert(messageTemplates).values({
      id: templateId,
      tenantId,
      name: "visit_confirmation",
      label: `${marker} visit`,
      body: "Hi {{1}}",
      variables: [{ field: "lead.first_name", fallback: null }],
    });
    const messageId = uuidv7();
    await tx.insert(messages).values({
      id: messageId,
      tenantId,
      leadId,
      templateId,
      templateName: "visit_confirmation",
      status: "sent",
      providerMessageId: `wamid.${marker}`,
      bodyEnc: await encryptField(tx, tenantId, MESSAGE_BODY, `Hi ${marker}`),
    });
    const callId = uuidv7();
    await tx.insert(calls).values({
      id: callId,
      tenantId,
      leadId,
      userId: owner.userId,
      status: "ringing",
      providerCallId: `CALL${marker}`,
    });
    const smartListId = uuidv7();
    await tx.insert(smartLists).values({
      id: smartListId,
      tenantId,
      userId: null,
      name: `${marker} hot`,
      filters: { tag: "hot" },
    });
    const towerId = uuidv7();
    await tx
      .insert(towers)
      .values({ id: towerId, tenantId, projectId, name: `${marker} T`, totalFloors: 10 });
    const unitId = uuidv7();
    await tx.insert(units).values({
      id: unitId,
      tenantId,
      projectId,
      towerId,
      unitNumber: `${marker}-101`,
      floor: 1,
      bhk: 2,
      carpetSqft: 800,
      pricePaise: 5_000_000_00n,
    });
    // M11: a property owner (a contact marked as owner) and their rental listing.
    const ownerContactId = await mkContact(`${marker} Landlord`, phone.replace(/\d$/, "7"));
    await tx
      .update(contacts)
      .set({ ownerSince: new Date() })
      .where(eq(contacts.id, ownerContactId));
    const rentalUnitId = uuidv7();
    await tx.insert(units).values({
      id: rentalUnitId,
      tenantId,
      listingKind: "rental",
      unitNumber: `${marker}-R1`,
      bhk: 2,
      locality: `${marker}nagar`,
      rentPaise: 25_000_00n,
      depositPaise: 1_00_000_00n,
      ownerId: ownerContactId,
    });
    // M46: a resale flat of the same owner with a live offer from the lead; a second flat with an
    // accepted offer and a deal running.
    const resaleUnitId = uuidv7();
    const resaleUnit2 = uuidv7();
    for (const [id, n] of [
      [resaleUnitId, "S1"],
      [resaleUnit2, "S2"],
    ] as const)
      await tx.insert(units).values({
        id,
        tenantId,
        listingKind: "resale",
        unitNumber: `${marker}-${n}`,
        bhk: 3,
        society: `${marker} Society`,
        locality: `${marker}nagar`,
        pricePaise: 90_00_000_00n,
        ownerId: ownerContactId,
        status: n === "S2" ? "blocked" : "available",
      });
    const resaleOfferId = uuidv7();
    const resaleAcceptedOfferId = uuidv7();
    await tx.insert(resaleOffers).values([
      {
        id: resaleOfferId,
        tenantId,
        unitId: resaleUnitId,
        leadId,
        amountPaise: 85_00_000_00n,
        note: `${marker} offer note`,
        offeredOn: "2026-12-01",
        createdBy: owner.userId,
      },
      {
        id: resaleAcceptedOfferId,
        tenantId,
        unitId: resaleUnit2,
        leadId,
        amountPaise: 88_00_000_00n,
        status: "accepted",
        offeredOn: "2026-11-20",
        decidedOn: "2026-11-22",
        createdBy: owner.userId,
      },
    ]);
    const resaleDealId = uuidv7();
    await tx.insert(resaleDeals).values({
      id: resaleDealId,
      tenantId,
      unitId: resaleUnit2,
      ownerId: ownerContactId,
      leadId,
      offerId: resaleAcceptedOfferId,
      agentId: owner.userId,
      pricePaise: 88_00_000_00n,
      tokenPaise: 1_00_000_00n,
      tokenOn: "2026-11-25",
      brokerageSellerPaise: 88_000_00n,
      brokerageBuyerPaise: 88_000_00n,
      notes: `${marker} deal note`,
      createdBy: owner.userId,
    });
    const leaseId = uuidv7();
    await tx.insert(leases).values({
      id: leaseId,
      tenantId,
      unitId: rentalUnitId,
      ownerId: ownerContactId,
      leadId,
      agentId: owner.userId,
      startOn: "2026-06-01",
      endOn: "2027-04-30",
      months: 11,
      rentPaise: 25_000_00n,
      notes: `${marker} lease note`,
      createdBy: owner.userId,
    });
    // M15: a developer mandate on the project, with the primary unit in its block.
    const mandateId = uuidv7();
    await tx.insert(mandates).values({
      id: mandateId,
      tenantId,
      developerId,
      projectId,
      startsOn: "2026-04-01",
      endsOn: "2027-03-31",
      targetUnits: 20,
      // No slabs: the firm's commission rules keep applying to the fixture project's bookings.
      notes: `${marker} mandate note`,
      createdBy: owner.userId,
    });
    await tx.update(units).set({ mandateId }).where(eq(units.id, unitId));
    // M16: a workflow and a waiting run for the lead.
    const workflowId = uuidv7();
    await tx.insert(workflows).values({
      id: workflowId,
      tenantId,
      name: `${marker} workflow`,
      enabled: true,
      trigger: "visit_done",
      steps: [{ kind: "notify", delayMinutes: 60, to: "lead_owner", text: `${marker} reminder` }],
      createdBy: owner.userId,
    });
    await tx.insert(workflowRuns).values({
      id: uuidv7(),
      tenantId,
      workflowId,
      leadId,
      nextAt: new Date(Date.now() + 86_400_000),
    });
    // M18: a live link to the project, a hold request through it, and a saved partner link (to
    // the firm's own link; real partner links name another firm).
    const inventoryShareToken = `${tenantId}.${randomBytes(24).toString("base64url")}`;
    const inventoryShareId = uuidv7();
    await tx.insert(inventoryShares).values({
      id: inventoryShareId,
      tenantId,
      projectId,
      partnerName: `${marker} partner`,
      tokenHash: liveHash(tenantId, inventoryShareToken),
      tokenEnc: await encryptField(tx, tenantId, SHARE_TOKEN, inventoryShareToken),
      expiresAt: new Date(Date.now() + 90 * 86_400_000),
      createdBy: owner.userId,
    });
    const holdRequestId = uuidv7();
    await tx.insert(partnerHoldRequests).values({
      id: holdRequestId,
      tenantId,
      shareId: inventoryShareId,
      unitId,
      requesterName: `${marker} requester`,
      requesterFirm: `${marker} partner firm`,
      hours: 24,
    });
    const partnerLinkId = uuidv7();
    await tx.insert(partnerLinks).values({
      id: partnerLinkId,
      tenantId,
      label: `${marker} partner link`,
      tokenEnc: await encryptField(tx, tenantId, PARTNER_TOKEN, inventoryShareToken),
      tokenHash: partnerHash(tenantId, inventoryShareToken),
      addedBy: owner.userId,
    });
    const priceSheetId = uuidv7();
    await tx.insert(priceSheets).values({
      id: priceSheetId,
      tenantId,
      projectId,
      name: `${marker} sheet`,
      effectiveFrom: "2026-04-01",
      baseRatePaise: 6_000_00n,
      activatedAt: new Date(),
    });
    const mediaId = uuidv7();
    await tx.insert(projectMedia).values({
      id: mediaId,
      tenantId,
      projectId,
      kind: "brochure",
      title: `${marker} brochure`,
      contentType: "application/pdf",
      sizeBytes: 10,
      storageKey: `tenant/${tenantId}/projects/${mediaId}`,
    });
    const shareId = uuidv7();
    const shareToken = newShareToken(tenantId);
    await tx.insert(shareLinks).values({
      id: shareId,
      tenantId,
      leadId,
      unitIds: [unitId],
      note: `${marker} share note`,
      tokenHash: blindIndex(tenantId, "identifier", `share:${shareToken}`),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
      createdBy: owner.userId,
    });
    const bookingId = uuidv7();
    await tx.insert(bookings).values({
      id: bookingId,
      tenantId,
      leadId,
      unitId,
      projectId,
      developerId,
      ownerId: owner.userId,
      bookedOn: "2026-10-01",
      agreementValuePaise: 5_000_000_00n,
      commissionBps: 200,
      commissionPaise: 10_000_000n,
      createdBy: owner.userId,
    });
    const bookingPaymentId = uuidv7();
    await tx.insert(bookingPayments).values({
      id: bookingPaymentId,
      tenantId,
      bookingId,
      label: `${marker} token`,
      dueOn: "2026-10-01",
      amountPaise: 1_00_000_00n,
    });
    // M21: a payment reminder that went out for the instalment.
    await tx.insert(paymentReminders).values({
      tenantId,
      bookingId,
      paymentId: bookingPaymentId,
      kind: "before",
      sentOn: "2026-09-24",
      dueOn: "2026-10-01",
      emailed: true,
    });
    // M20: the buyer's private page link on the booking.
    const buyerLinkId = uuidv7();
    const buyerLinkToken = `${tenantId}.${randomBytes(24).toString("base64url")}`;
    await tx.insert(buyerPortalLinks).values({
      id: buyerLinkId,
      tenantId,
      bookingId,
      tokenHash: blindIndex(tenantId, "identifier", `buyer:${buyerLinkToken}`),
      tokenEnc: await encryptField(
        tx,
        tenantId,
        { table: "buyer_portal_links", column: "token" },
        buyerLinkToken,
      ),
      createdBy: owner.userId,
    });
    await tx.insert(buyerPortalCodes).values({
      tenantId,
      linkId: buyerLinkId,
      codeHash: blindIndex(tenantId, "identifier", `buyer-code:${buyerLinkId}:123456`),
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });
    const buyerSessionId = uuidv7();
    await tx.insert(buyerPortalSessions).values({
      id: buyerSessionId,
      tenantId,
      linkId: buyerLinkId,
      secretHash: blindIndex(tenantId, "identifier", `buyer-session:${buyerSessionId}:${marker}`),
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    // M19: the partner registered the buyer; the booking created their payout.
    const channelRegistrationId = uuidv7();
    await tx.insert(channelPartnerRegistrations).values({
      id: channelRegistrationId,
      tenantId,
      leadId,
      contactId,
      partnerUserId: partner.userId,
      registeredAt: new Date("2026-09-01T00:00:00Z"),
      protectedUntil: new Date(Date.now() + 90 * 86_400_000),
    });
    const channelPayoutId = uuidv7();
    await tx.insert(channelPartnerPayouts).values({
      id: channelPayoutId,
      tenantId,
      bookingId,
      registrationId: channelRegistrationId,
      partnerUserId: partner.userId,
      payoutBps: 100,
      amountPaise: 5_000_000n,
    });
    const commissionRuleId = uuidv7();
    await tx.insert(commissionRules).values({
      id: commissionRuleId,
      tenantId,
      developerId,
      percentBps: 200,
      effectiveFrom: "2026-04-01",
    });
    const invoiceBase = {
      tenantId,
      bookingId,
      developerId,
      billedName: `${marker} Developer`,
      billedStateCode: "24",
      supplierStateCode: "24",
      placeOfSupply: "24",
      invoiceDate: "2026-10-05",
      taxablePaise: 10_000_000n,
      cgstPaise: 900_000n,
      sgstPaise: 900_000n,
      totalPaise: 11_800_000n,
      createdBy: owner.userId,
    };
    const invoiceId = uuidv7();
    await tx.insert(invoices).values({
      ...invoiceBase,
      id: invoiceId,
      status: "issued",
      number: `INV/2026-27/${marker.slice(0, 4)}`,
      fy: "2026-27",
      seq: 1,
      supplierGstin: "24AAAAA0000A1Z5",
      issuedAt: new Date(),
      issuedBy: owner.userId,
      dueDate: "2026-10-20",
    });
    await tx.insert(invoiceCounters).values({ tenantId, fy: "2026-27", lastSeq: 1 });
    const draftInvoiceId = uuidv7();
    await tx.insert(invoices).values({ ...invoiceBase, id: draftInvoiceId });
    const invoiceLineId = uuidv7();
    await tx.insert(invoiceLines).values({
      id: invoiceLineId,
      tenantId,
      invoiceId,
      description: `${marker} brokerage`,
      amountPaise: 10_000_000n,
    });
    const invoicePaymentId = uuidv7();
    await tx.insert(invoicePayments).values({
      id: invoicePaymentId,
      tenantId,
      invoiceId,
      receivedOn: "2026-10-10",
      amountPaise: 1_000_000n,
      tdsPaise: 50_000n,
      createdBy: owner.userId,
    });
    // M23: a target and a pending incentive for the agent.
    await tx.insert(salesTargets).values({
      tenantId,
      userId: agent.userId,
      month: "2026-12-01",
      visits: 12,
      bookings: 2,
      valuePaise: 20_000_000_00n,
      setBy: owner.userId,
    });
    const incentiveId = uuidv7();
    await tx.insert(incentives).values({
      id: incentiveId,
      tenantId,
      userId: agent.userId,
      month: "2026-12-01",
      kind: "booking",
      bookingId,
      basePaise: 10_000_000n,
      shareBps: 1000,
      amountPaise: 1_000_000n,
    });
    // M24: a draft campaign (with the buyer on its list) and an ad spend line.
    const campaignId = uuidv7();
    await tx.insert(campaigns).values({
      id: campaignId,
      tenantId,
      name: `${marker} campaign`,
      channel: "whatsapp",
      templateId,
      createdBy: owner.userId,
    });
    await tx.insert(campaignRecipients).values({ tenantId, campaignId, leadId, contactId });
    const adSpendId = uuidv7();
    await tx.insert(adSpends).values({
      id: adSpendId,
      tenantId,
      month: "2026-12-01",
      source: "social",
      label: `${marker} ads`,
      amountPaise: 5_000_000n,
      createdBy: owner.userId,
    });
    // M28: a sent booking form on the booking, and the firm's own allotment letter wording.
    const paperId = uuidv7();
    await tx.insert(bookingPapers).values({
      id: paperId,
      tenantId,
      bookingId,
      leadId,
      kind: "booking_form",
      number: "BF/2026-27/0001",
      status: "sent",
      snapshot: {
        values: Object.fromEntries(PAPER_FIELDS.map((f) => [f, `${marker} ${f}`])) as PaperValues,
        body: `${marker} wording {{buyer.name}}`,
        payments: [],
      },
      contentHash: `${marker}-paper-hash`,
      sentAt: new Date(),
      sentBy: owner.userId,
      createdBy: owner.userId,
    });
    await tx.insert(paperTemplates).values({
      tenantId,
      kind: "allotment_letter",
      body: `${marker} allotment wording for {{buyer.name}}`,
    });
    // M29: the buyer wrote on WhatsApp: an inbound message and the lead's chat.
    await tx.insert(messages).values({
      id: uuidv7(),
      tenantId,
      leadId,
      templateName: null,
      direction: "in",
      kind: "text",
      status: "received",
      providerMessageId: `wamid.in.${marker}`,
      bodyEnc: await encryptField(tx, tenantId, MESSAGE_BODY, `Is it available? ${marker}`),
    });
    const waThreadId = uuidv7();
    await tx.insert(waThreads).values({
      id: waThreadId,
      tenantId,
      leadId,
      lastMessageAt: new Date(),
      lastDirection: "in",
      lastInboundAt: new Date(),
      previewEnc: await encryptField(tx, tenantId, THREAD_PREVIEW, `Is it available? ${marker}`),
      unread: 1,
    });
    // M30: a live portal listing on the rental home, a photo and a feed.
    const portalListingId = uuidv7();
    await tx.insert(portalListings).values({
      id: portalListingId,
      tenantId,
      unitId: rentalUnitId,
      ref: "HZ-1001",
      headline: `2 BHK for rent ${marker}`,
      status: "live",
      firstLiveAt: new Date(),
    });
    const listingPhotoId = uuidv7();
    await tx.insert(listingPhotos).values({
      id: listingPhotoId,
      tenantId,
      unitId: rentalUnitId,
      contentType: "image/jpeg",
      sizeBytes: 100,
      storageKey: `tenant/${tenantId}/listings/${listingPhotoId}`,
    });
    const listingFeedId = uuidv7();
    await tx.insert(listingFeeds).values({
      id: listingFeedId,
      tenantId,
      portal: "99acres",
      name: `Feed ${marker}`,
      kinds: ["rental"],
      tokenHash: `feedhash-${marker}`,
      tokenEnc: await encryptField(tx, tenantId, FEED_TOKEN, `${tenantId}.feedtoken${marker}`),
      contactName: "Sales desk",
      contactPhoneEnc: await encryptField(tx, tenantId, FEED_PHONE, "+919800000000"),
      createdBy: owner.userId,
    });
    // M36: someone snoozed a win-back on the second lead.
    const winbackId = uuidv7();
    await tx.insert(winbacks).values({
      id: winbackId,
      tenantId,
      leadId: leadId2,
      lostAt: new Date(Date.now() - 100 * 86_400_000),
      decision: "snoozed",
      quietUntil: new Date(Date.now() + 30 * 86_400_000),
      decidedBy: owner.userId,
    });
    // M37: the unit's price went up, and the owner told the lead about the project.
    await tx.insert(unitPriceEvents).values({
      id: uuidv7(),
      tenantId,
      unitId,
      projectId,
      kind: "changed",
      oldPaise: 9_000_000_00n,
      newPaise: 9_500_000_00n,
      source: "edit",
      changedBy: owner.userId,
    });
    const priceAlertId = uuidv7();
    await tx.insert(priceAlerts).values({
      id: priceAlertId,
      tenantId,
      projectId,
      kind: "price_up",
      headline: `Prices revised ${marker}`,
      templateId,
      sentBy: owner.userId,
      sentCount: 1,
    });
    await tx.insert(priceAlertRecipients).values({
      id: uuidv7(),
      tenantId,
      alertId: priceAlertId,
      leadId,
      projectId,
    });
    // M38: the first buyer referred the second; the booking earned them a reward.
    const referrerId = uuidv7();
    const referralCode = Array.from(
      { length: 6 },
      (_, i) => "ABCDEFGHJK"[(i * 7 + marker.length) % 10],
    ).join("");
    await tx.insert(referrers).values({
      id: referrerId,
      tenantId,
      contactId,
      leadId,
      code: referralCode,
      tokenHash: `fixture-${referrerId}`,
      createdBy: owner.userId,
    });
    const referralId = uuidv7();
    await tx.insert(referrals).values({
      id: referralId,
      tenantId,
      referrerId,
      leadId: leadId2,
      via: "staff",
      createdBy: owner.userId,
    });
    const referralRewardId = uuidv7();
    await tx.insert(referralRewards).values({
      id: referralRewardId,
      tenantId,
      referralId,
      referrerId,
      bookingId,
      kind: "cash",
      amountPaise: 2_500_000n,
    });
    // M42: the booking's handover is under way, with one open snag.
    await tx.insert(possessions).values({
      id: uuidv7(),
      tenantId,
      bookingId,
      offerOn: "2026-12-01",
      checklist: { possession_letter: "2026-12-01" },
      createdBy: owner.userId,
    });
    const snagId = uuidv7();
    await tx.insert(snagItems).values({
      id: snagId,
      tenantId,
      bookingId,
      room: "kitchen",
      description: "Tap leaks",
      source: "staff",
      reportedBy: owner.userId,
    });
    // M43: the project takes EOIs; the lead paid a token and is first in the queue.
    await tx
      .update(projects)
      .set({ eoiOpen: true, eoiTokenPaise: 1_00_000_00n })
      .where(eq(projects.id, projectId));
    const eoiId = uuidv7();
    await tx.insert(eois).values({
      id: eoiId,
      tenantId,
      projectId,
      leadId,
      queueNo: 1,
      tokenPaise: 1_00_000_00n,
      paidOn: "2026-12-01",
      mode: "cheque",
      reference: "CHQ 104455",
      bhk: [3],
      createdBy: owner.userId,
    });
    // M44: the agent set the lead aside in their calling queue until tomorrow.
    await tx.insert(callQueueSkips).values({
      id: uuidv7(),
      tenantId,
      leadId,
      userId: agent.userId,
      until: new Date(Date.now() + 86_400_000),
      reason: "tomorrow",
    });
    // M35: the two leads look like the same buyer.
    const duplicatePairId = uuidv7();
    await tx.insert(duplicatePairs).values({
      id: duplicatePairId,
      tenantId,
      leadA: leadId < leadId2 ? leadId : leadId2,
      leadB: leadId < leadId2 ? leadId2 : leadId,
      reason: "name",
    });
    // M34: the agent's leave cover, with one lead moved to the owner.
    const handoverId = uuidv7();
    await tx.insert(handovers).values({
      id: handoverId,
      tenantId,
      fromUserId: agent.userId,
      kind: "leave",
      split: "one",
      status: "active",
      returnAt: new Date("2030-01-10T01:30:00Z"),
      counts: { leads: 1, tasks: 0, visits: 0 },
      createdBy: owner.userId,
    });
    await tx.insert(handoverMoves).values({
      id: uuidv7(),
      tenantId,
      handoverId,
      leadId,
      toUserId: owner.userId,
    });
    // M33: the owner's private calendar link.
    const calendarFeedId = uuidv7();
    await tx.insert(calendarFeeds).values({
      id: calendarFeedId,
      tenantId,
      userId: owner.userId,
      tokenHash: `calendar-hash-${marker}`,
      tokenEnc: await encryptField(
        tx,
        tenantId,
        CALENDAR_TOKEN,
        `${tenantId}.calendartoken${marker}`,
      ),
    });
    // M32: this morning's digest row for the owner (counts only).
    const dailyDigestId = uuidv7();
    await tx.insert(dailyDigests).values({
      id: dailyDigestId,
      tenantId,
      userId: owner.userId,
      day: "2030-01-02",
      status: "sent",
      counts: {
        visits: 1,
        pickups: 0,
        tasksToday: 1,
        overdue: 0,
        waiting: 0,
        hotQuiet: 1,
        wentCold: 0,
        paymentsDue: 0,
        paymentsOverdue: 0,
      },
      sentAt: new Date(),
    });
    // M27: the buyer's lead score.
    await tx.insert(leadScores).values({
      tenantId,
      leadId,
      score: 72,
      band: "hot",
      factors: [{ key: "visit_hot", points: 18 }],
      hotAt: new Date(),
    });
    // M26: an open quote for the buyer on the unit.
    const quoteId = uuidv7();
    await tx.insert(quotes).values({
      id: quoteId,
      tenantId,
      number: "QT/2026-27/0001",
      leadId,
      unitId,
      projectId,
      breakdown: {
        source: "price",
        basis: null,
        areaSqft: null,
        ratePaise: null,
        floorRisePaise: "0",
        basicPaise: "500000000",
        charges: [],
        discountPaise: "0",
        agreementPaise: "500000000",
        gstBps: 500,
        gstPaise: "25000000",
        stampDutyBps: 490,
        stampDutyPaise: "24500000",
        registrationBps: 100,
        registrationPaise: "5000000",
        extras: [],
        totalPaise: "554500000",
      },
      agreementPaise: 500_000_000n,
      totalPaise: 554_500_000n,
      validTill: "2099-12-31",
      note: `${marker} quote note`,
      tokenHash: `${marker}-quote-hash`,
      createdBy: owner.userId,
    });
    // M25: a loan file on the booking.
    await tx.insert(loanCases).values({
      tenantId,
      bookingId,
      status: "applied",
      bank: `${marker} Bank`,
      appliedPaise: 5_000_000_00n,
      checklist: [{ key: "pan", label: null, done: false, doneOn: null }],
      createdBy: owner.userId,
    });
    // M22: a collection follow-up note on the issued invoice.
    await tx.insert(invoiceFollowups).values({
      tenantId,
      invoiceId,
      note: `${marker} promised next week`,
      promisedOn: "2026-10-25",
      nextOn: "2026-10-26",
      createdBy: owner.userId,
    });
    const customFieldId = uuidv7();
    await tx.insert(customFieldDefs).values({
      id: customFieldId,
      tenantId,
      entity: "lead",
      key: "probe",
      label: `${marker} field`,
      type: "text",
      createdBy: owner.userId,
    });
    await tx.insert(customFieldDefs).values({
      id: uuidv7(),
      tenantId,
      entity: "lead",
      key: "probe_file",
      label: `${marker} file field`,
      type: "file",
      position: 1,
      createdBy: owner.userId,
    });
    const fileBase = {
      tenantId,
      kind: "document" as const,
      fileNameEnc: await encryptField(
        tx,
        tenantId,
        { table: "attachments", column: "file_name" },
        `${marker}.pdf`,
      ),
      contentType: "application/pdf",
      sizeBytes: 10,
    };
    const receiptId = uuidv7();
    await tx.insert(attachments).values({
      ...fileBase,
      id: receiptId,
      entityType: "booking_payment",
      entityId: bookingPaymentId,
      storageKey: `tenant/${tenantId}/docs/${uuidv7()}`,
    });
    // M45: a construction stage, an installment waiting on it, and a site update with a photo.
    const constructionStageId = uuidv7();
    await tx.insert(constructionStages).values({
      id: constructionStageId,
      tenantId,
      projectId,
      name: `${marker} Slab 5`,
      createdBy: owner.userId,
    });
    await tx
      .update(bookingPayments)
      .set({ stageId: constructionStageId })
      .where(eq(bookingPayments.id, bookingPaymentId));
    const constructionUpdateId = uuidv7();
    await tx.insert(constructionUpdates).values({
      id: constructionUpdateId,
      tenantId,
      projectId,
      stageId: constructionStageId,
      title: `${marker} slab cast`,
      postedOn: "2026-12-01",
      createdBy: owner.userId,
    });
    const constructionPhotoId = uuidv7();
    await tx.insert(attachments).values({
      ...fileBase,
      id: constructionPhotoId,
      entityType: "construction_update",
      entityId: constructionUpdateId,
      contentType: "image/jpeg",
      storageKey: `tenant/${tenantId}/docs/${uuidv7()}`,
    });
    // M47: an expense for the project, with a bill.
    const expenseId = uuidv7();
    await tx.insert(expenses).values({
      id: expenseId,
      tenantId,
      spentOn: "2026-12-01",
      category: "office",
      amountPaise: 11_800_00n,
      gstPaise: 1_800_00n,
      paidTo: `${marker} Stationers`,
      note: `${marker} expense note`,
      projectId,
      recurring: true,
      createdBy: owner.userId,
    });
    const expenseBillId = uuidv7();
    await tx.insert(attachments).values({
      ...fileBase,
      id: expenseBillId,
      entityType: "expense",
      entityId: expenseId,
      contentType: "application/pdf",
      storageKey: `tenant/${tenantId}/docs/${uuidv7()}`,
    });
    const customFileId = uuidv7();
    await tx.insert(attachments).values({
      ...fileBase,
      id: customFileId,
      entityType: "lead",
      entityId: leadId,
      fieldKey: "probe_file",
      storageKey: `tenant/${tenantId}/docs/${uuidv7()}`,
    });
    await tx
      .update(leads)
      .set({ custom: { probe: `${marker} value`, probe_file: customFileId } })
      .where(eq(leads.id, leadId));
    const savedReportId = uuidv7();
    await tx.insert(savedReports).values({
      id: savedReportId,
      tenantId,
      name: `${marker} report`,
      entity: "leads",
      spec: { groupBy: "stage", measure: "count" },
      userId: null,
      createdBy: owner.userId,
    });
    const dataRequestId = uuidv7();
    const erasureRequestId = uuidv7();
    await tx.insert(dataRequests).values([
      {
        id: dataRequestId,
        tenantId,
        kind: "access",
        channel: "email",
        contactId,
        receivedOn: "2026-04-01",
        dueOn: "2026-05-01",
        details: `${marker} wants a copy`,
        createdBy: owner.userId,
      },
      {
        id: erasureRequestId,
        tenantId,
        kind: "erasure",
        channel: "phone",
        contactId,
        receivedOn: "2026-04-01",
        dueOn: "2026-05-01",
        createdBy: owner.userId,
      },
    ]);
    // M10: Homediza's invoice to this firm, and its plan.
    await ensureSubscription(tx, tenantId);
    const billingInvoice = await insertInvoice(tx, "2026-27", "ISO", {
      tenantId,
      status: "paid",
      invoiceDate: "2026-04-01",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      seats: 2,
      pricePerSeatPaise: 49_900n,
      gstBps: 1800,
      taxablePaise: 99_800n,
      cgstPaise: 8_982n,
      sgstPaise: 8_982n,
      igstPaise: 0n,
      totalPaise: 117_764n,
      billedName: `${marker} firm`,
      billedStateCode: "24",
      supplierStateCode: "24",
      placeOfSupply: "24",
      provider: "stub",
      providerPaymentId: `iso_${tenantId}`,
      paidAt: new Date(),
    });
    return {
      billingInvoiceId: billingInvoice.id,
      dataRequestId,
      erasureRequestId,
      customFieldId,
      savedReportId,
      bookingId,
      bookingPaymentId,
      receiptId,
      customFileId,
      commissionRuleId,
      invoiceId,
      draftInvoiceId,
      invoiceLineId,
      invoicePaymentId,
      incentiveId,
      campaignId,
      adSpendId,
      quoteId,
      paperId,
      waThreadId,
      portalListingId,
      listingPhotoId,
      listingFeedId,
      dailyDigestId,
      calendarFeedId,
      handoverId,
      duplicatePairId,
      winbackId,
      priceAlertId,
      referrerId,
      referralCode,
      referredLeadId: leadId2,
      referralRewardId,
      snagId,
      eoiId,
      constructionStageId,
      constructionUpdateId,
      constructionPhotoId,
      expenseId,
      expenseBillId,
      resaleUnitId,
      resaleOfferId,
      resaleAcceptedOfferId,
      resaleDealId,
      membershipId,
      teamId,
      inviteId,
      developerId,
      projectId,
      pipelineId: pipeline.id,
      stageId,
      contactId,
      leadId,
      leadId2,
      noteId,
      attachmentId,
      consentId,
      importId,
      sourceId,
      inboundId,
      ruleId,
      notificationId,
      sourceToken,
      taskId,
      visitId,
      templateId,
      messageId,
      callId,
      smartListId,
      towerId,
      unitId,
      ownerContactId,
      rentalUnitId,
      leaseId,
      mandateId,
      workflowId,
      inventoryShareId,
      inventoryShareToken,
      holdRequestId,
      partnerLinkId,
      channelRegistrationId,
      channelPayoutId,
      buyerLinkId,
      buyerLinkToken,
      priceSheetId,
      mediaId,
      shareId,
      shareToken,
    };
  });

  const [noticeId, auditEventId] = await asAdmin(async (c) => [
    (await c.query("SELECT id FROM privacy_notices WHERE tenant_id = $1 LIMIT 1", [tenantId]))
      .rows[0].id as string,
    (await c.query("SELECT id FROM audit_events WHERE tenant_id = $1 LIMIT 1", [tenantId])).rows[0]
      .id as string,
  ]);

  const ownerCtx = (await loadTenantContext(
    tenantId,
    {
      userId: owner.userId,
      userName: `${marker} Owner`,
      email: owner.email,
      sessionId: owner.sessionId,
    },
    meta,
  ))!;
  const ownerUserCtx: UserContext = {
    kind: "user",
    ...meta,
    sessionId: owner.sessionId,
    userId: owner.userId,
    userName: `${marker} Owner`,
    email: owner.email,
    activeTenantId: tenantId,
    mfaEnrolled: true,
    mfaVerified: true,
  };
  return {
    marker,
    tenantId,
    ownerUserId: owner.userId,
    ownerSessionId: owner.sessionId,
    ownerEmail: owner.email,
    agentUserId: agent.userId,
    channelPartnerUserId: partner.userId,
    inviteToken: `${tenantId}.${inviteSecret}`,
    noticeId,
    auditEventId,
    ...ids,
    ownerCtx,
    ownerUserCtx,
  };
}
