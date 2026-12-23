import "server-only";
import { pauseOwnerListings } from "./portal-listings";
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptOptional } from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import {
  activities,
  attachments,
  bookingPapers,
  bookings,
  loanCases,
  quotes,
  leadScores,
  calls,
  consents,
  contacts,
  dataRequests,
  inboundLeads,
  leadImportRows,
  leads,
  leases,
  messages,
  waThreads,
  notes,
  notifications,
  pipelineStages,
  shareLinks,
  buyerPortalLinks,
  siteVisits,
  tasks,
  units,
} from "@/server/db/schema";
import { ConflictError, NotFoundError, ValidationError } from "@/server/ops/errors";
import { F } from "./leads";
import {
  DATA_REQUEST_CHANNELS,
  DATA_REQUEST_DAYS,
  DATA_REQUEST_KINDS,
  ERASED_NAME,
} from "@/lib/data-requests";
import { istDateKey } from "@/lib/format";
import { normalizeEmail, normalizePhone } from "@/lib/phone";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import { eraseEoiNotes } from "./eoi";
import { eraseResaleText } from "./resale";
import { erasePossessionText } from "./possession";
import { eraseReferrer } from "./referrals";

type Ctx = { tenantId: string; userId: string };

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export const dataRequestInput = z
  .object({
    kind: z.enum(DATA_REQUEST_KINDS),
    channel: z.enum(DATA_REQUEST_CHANNELS),
    receivedOn: z.iso.date(),
    /** How the person is found: their mobile number, their email, or the lead it was raised from. */
    phone: z.string().trim().max(20).optional(),
    email: z.string().trim().max(120).optional(),
    leadId: z.uuid().optional(),
    details: freeText(1000).optional(),
  })
  .refine((v) => v.receivedOn <= istDateKey(new Date()), {
    message: "The date can't be in the future.",
    path: ["receivedOn"],
  });

/** The contact a request is about, by lead, phone hash or email hash. Null when nothing matches. */
async function findContact(
  tx: Tx,
  ctx: Ctx,
  v: { phone?: string | undefined; email?: string | undefined; leadId?: string | undefined },
): Promise<string | null> {
  if (v.leadId) {
    const [l] = await tx
      .select({ contactId: leads.contactId })
      .from(leads)
      .where(eq(leads.id, v.leadId));
    if (!l) throw new NotFoundError();
    return l.contactId;
  }
  const conds = [];
  if (v.phone) {
    const p = normalizePhone(v.phone);
    if (!p)
      throw new ValidationError("Enter a valid mobile number.", {
        phone: ["Enter a valid mobile number."],
      });
    const h = blindIndex(ctx.tenantId, "phone", p);
    conds.push(eq(contacts.phoneHash, h), eq(contacts.altPhoneHash, h));
  }
  if (v.email) {
    const e = normalizeEmail(v.email);
    if (!e) throw new ValidationError("Enter a valid email.", { email: ["Enter a valid email."] });
    conds.push(eq(contacts.emailHash, blindIndex(ctx.tenantId, "email", e)));
  }
  if (!conds.length)
    throw new ValidationError("Enter the person's mobile number or email.", {
      phone: ["Enter the person's mobile number or email."],
    });
  const found = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(or(...conds), isNull(contacts.anonymizedAt)))
    .orderBy(desc(contacts.createdAt))
    .limit(2);
  if (found.length > 1)
    throw new ConflictError(
      "More than one contact matches. Open the lead and raise the request from there.",
    );
  return found[0]?.id ?? null;
}

export async function createDataRequest(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof dataRequestInput>,
) {
  const contactId = await findContact(tx, ctx, input);
  const id = uuidv7();
  await tx.insert(dataRequests).values({
    id,
    tenantId: ctx.tenantId,
    kind: input.kind,
    channel: input.channel,
    contactId,
    receivedOn: input.receivedOn,
    dueOn: addDays(input.receivedOn, DATA_REQUEST_DAYS),
    details: input.details ?? null,
    createdBy: ctx.userId,
  });
  // Never the phone or email: only what kind of request and whether someone matched.
  await record(tx, actor, {
    action: "data_request.create",
    entityType: "data_request",
    entityId: id,
    after: { kind: input.kind, channel: input.channel, matched: contactId !== null },
  });
  return { id, matched: contactId !== null };
}

async function openRequest(tx: Tx, id: string) {
  const [r] = await tx.select().from(dataRequests).where(eq(dataRequests.id, id));
  if (!r) throw new NotFoundError();
  if (r.status !== "open") throw new ConflictError("This request is already closed.");
  return r;
}

export const resolveInput = z.object({
  id: z.uuid(),
  status: z.enum(["done", "rejected"]),
  resolution: freeText(1000).pipe(z.string().min(2, "Say what was done, in a line.")),
});

/** Close an access or correction request (or reject any request) with a short note. */
export async function resolveDataRequest(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof resolveInput>,
) {
  const r = await openRequest(tx, input.id);
  if (r.kind === "erasure" && input.status === "done" && r.contactId)
    throw new ConflictError("Use Erase to complete an erasure request.");
  await tx
    .update(dataRequests)
    .set({
      status: input.status,
      resolution: input.resolution,
      resolvedAt: new Date(),
      resolvedBy: ctx.userId,
    })
    .where(eq(dataRequests.id, r.id));
  await record(tx, actor, {
    action: input.status === "done" ? "data_request.complete" : "data_request.reject",
    entityType: "data_request",
    entityId: r.id,
    after: { kind: r.kind, status: input.status },
  });
  return { id: r.id };
}

/**
 * Erase a person (DPDP s.12): the contact is anonymised, and everything about them that isn't a
 * financial record is cleared or deleted. Leads without a booking are deleted (retention purges them
 * after 30 days); leads with a booking stay, under "Erased contact", because GST invoices and receipts
 * must be kept (ADR 0013). Returns the storage keys to remove after the transaction.
 */
export async function eraseForRequest(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: { id: string; resolution?: string | undefined },
) {
  const r = await openRequest(tx, input.id);
  if (r.kind !== "erasure") throw new ConflictError("Only erasure requests can erase.");
  if (!r.contactId) throw new ConflictError("No contact matched this request.");
  const c = r.contactId;
  const now = new Date();
  const leadRows = await tx.select({ id: leads.id }).from(leads).where(eq(leads.contactId, c));
  const ids = leadRows.map((l) => l.id);
  const booked = ids.length
    ? (
        await tx
          .selectDistinct({ leadId: bookings.leadId })
          .from(bookings)
          .where(inArray(bookings.leadId, ids))
      ).map((b) => b.leadId)
    : [];
  const objects: string[] = [];
  const counts: Record<string, number> = { leads: ids.length, keptForInvoices: booked.length };

  await tx
    .update(contacts)
    .set({
      name: ERASED_NAME,
      phoneEnc: null,
      phoneHash: null,
      altPhoneEnc: null,
      altPhoneHash: null,
      emailEnc: null,
      emailHash: null,
      panEnc: null,
      aadhaarLast4: null,
      language: null,
      city: null,
      custom: {},
      anonymizedAt: now,
    })
    .where(eq(contacts.id, c));
  // Consent history stays as proof (purpose, dates); evidence references go, and all are withdrawn.
  await tx
    .update(consents)
    .set({ evidence: {}, withdrawnAt: sql`coalesce(${consents.withdrawnAt}, ${now})` })
    .where(eq(consents.contactId, c));
  const files = await tx
    .delete(attachments)
    .where(
      or(
        and(eq(attachments.entityType, "contact"), eq(attachments.entityId, c)),
        ids.length
          ? and(eq(attachments.entityType, "lead"), inArray(attachments.entityId, ids))
          : sql`false`,
      ),
    )
    .returning({ key: attachments.storageKey, deletedAt: attachments.deletedAt });
  for (const f of files) if (!f.deletedAt) objects.push(f.key);
  counts.files = files.length;
  // M38: their referral link stops working.
  counts.referralLinks = await eraseReferrer(tx, c, now);
  // M42: what the buyer typed about their flat, and the handover notes.
  counts.snagsCleared = ids.length ? await erasePossessionText(tx, ids) : 0;
  // M43: notes on their pre-launch EOIs.
  counts.eoiNotes = await eraseEoiNotes(tx, ids);
  // M46: notes on their resale offers and deals (as buyer).
  counts.resaleNotes = await eraseResaleText(tx, ids, null);
  await tx
    .delete(leadImportRows)
    .where(
      or(
        eq(leadImportRows.matchContactId, c),
        ids.length ? inArray(leadImportRows.leadId, ids) : sql`false`,
      ),
    );

  if (ids.length) {
    counts.notes = (
      await tx.delete(notes).where(inArray(notes.leadId, ids)).returning({ id: notes.id })
    ).length;
    await tx.delete(activities).where(inArray(activities.leadId, ids));
    await tx.delete(tasks).where(inArray(tasks.leadId, ids));
    await tx.delete(notifications).where(inArray(notifications.leadId, ids));
    await tx.delete(shareLinks).where(inArray(shareLinks.leadId, ids));
    // M26: quotes keep their numbers and amounts (a booked one is the firm's record); the agent's
    // note goes and the buyer's link stops working.
    await tx
      .update(quotes)
      .set({ note: null, tokenHash: null, tokenEnc: null })
      .where(inArray(quotes.leadId, ids));
    // M28: booking papers keep their numbers, dates and answers (the firm's record); the buyer's
    // name in the snapshot, their decline reason and any pending code go.
    await tx
      .update(bookingPapers)
      .set({
        snapshot: sql`jsonb_set(${bookingPapers.snapshot}, '{values,buyer.name}', to_jsonb(${ERASED_NAME}::text))`,
        declineReason: null,
        codeHash: null,
        codeExpiresAt: null,
      })
      .where(inArray(bookingPapers.leadId, ids));
    // M27: an erased buyer is not scored.
    await tx.delete(leadScores).where(inArray(leadScores.leadId, ids));
    // The buyer page shows the person's booking: its links (and sessions, codes) go.
    await tx
      .delete(buyerPortalLinks)
      .where(
        inArray(
          buyerPortalLinks.bookingId,
          tx.select({ id: bookings.id }).from(bookings).where(inArray(bookings.leadId, ids)),
        ),
      );
    await tx.delete(inboundLeads).where(inArray(inboundLeads.leadId, ids));
    await tx
      .update(messages)
      .set({ bodyEnc: null, paramsEnc: null })
      .where(inArray(messages.leadId, ids));
    // M29: the chat's last-message preview goes with the message text.
    await tx.update(waThreads).set({ previewEnc: null }).where(inArray(waThreads.leadId, ids));
    const rec = await tx
      .select({ key: calls.recordingKey })
      .from(calls)
      .where(and(inArray(calls.leadId, ids), isNotNull(calls.recordingKey)));
    for (const x of rec) if (x.key) objects.push(x.key);
    await tx
      .update(calls)
      .set({ note: null, recordingKey: null })
      .where(inArray(calls.leadId, ids));
    await tx
      .update(siteVisits)
      .set({
        pickupAddressEnc: null,
        pickupNote: null,
        feedback: null,
        buyerComment: null,
        ratingTokenHash: null,
        ratingTokenEnc: null,
      })
      .where(inArray(siteVisits.leadId, ids));
    await tx
      .update(leads)
      .set({ custom: {}, tags: [], lostReason: null, lostReasonCode: null })
      .where(inArray(leads.id, ids));
    // Leases stay as the firm's record of the let (rent, term, brokerage); free text goes.
    counts.leases = (
      await tx
        .update(leases)
        .set({ notes: null, endReason: null })
        .where(inArray(leases.leadId, ids))
        .returning({ id: leases.id })
    ).length;
    if (booked.length) {
      await tx
        .update(bookings)
        .set({ custom: {}, notes: null })
        .where(inArray(bookings.leadId, booked));
      // M25: loan files stay with the booking (lender, amounts); free text and custom items go.
      await tx
        .update(loanCases)
        .set({
          nextNote: null,
          closedReason: null,
          checklist: sql`coalesce((select jsonb_agg(e) from jsonb_array_elements(${loanCases.checklist}) e where e->>'label' is null), '[]'::jsonb)`,
        })
        .where(
          inArray(
            loanCases.bookingId,
            tx.select({ id: bookings.id }).from(bookings).where(inArray(bookings.leadId, booked)),
          ),
        );
    }
    const removable = ids.filter((i) => !booked.includes(i));
    if (removable.length)
      await tx
        .update(leads)
        .set({ deletedAt: sql`coalesce(${leads.deletedAt}, ${now})` })
        .where(inArray(leads.id, removable));
  }

  // As a landlord: lease notes about their homes go too.
  await tx.update(leases).set({ notes: null, endReason: null }).where(eq(leases.ownerId, c));
  // M46: and notes on resale deals and offers for their flats.
  await eraseResaleText(tx, [], c);
  // M30: and their homes come off the portals.
  await pauseOwnerListings(tx, c, now);

  await tx
    .update(dataRequests)
    .set({
      status: "done",
      resolution: input.resolution ?? null,
      resolvedAt: now,
      resolvedBy: ctx.userId,
    })
    .where(eq(dataRequests.id, r.id));
  await record(tx, actor, {
    action: "data_request.erase",
    entityType: "data_request",
    entityId: r.id,
    after: counts,
  });
  return { id: r.id, objects, counts };
}

/**
 * What the firm holds about the person, for an access request. Decrypted for the person; the file is
 * downloaded once by someone with privacy.manage and the download is audited.
 */
export async function accessReport(tx: Tx, ctx: Ctx, requestId: string) {
  const [r] = await tx.select().from(dataRequests).where(eq(dataRequests.id, requestId));
  if (!r) throw new NotFoundError();
  if (r.kind !== "access") throw new ConflictError("Only access requests have a data report.");
  if (!r.contactId) throw new ConflictError("No contact matched this request.");
  const [c] = await tx.select().from(contacts).where(eq(contacts.id, r.contactId));
  if (!c) throw new NotFoundError();
  const dec = (f: (typeof F)[keyof typeof F], v: string | null) =>
    decryptOptional(tx, ctx.tenantId, f, v);
  const leadRows = await tx
    .select({
      id: leads.id,
      stage: pipelineStages.name,
      source: leads.source,
      budgetMinPaise: leads.budgetMinPaise,
      budgetMaxPaise: leads.budgetMaxPaise,
      bhk: leads.bhk,
      localities: leads.localities,
      custom: leads.custom,
      createdAt: leads.createdAt,
    })
    .from(leads)
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(and(eq(leads.contactId, c.id), isNull(leads.deletedAt)))
    .orderBy(asc(leads.createdAt));
  const ids = leadRows.map((l) => l.id);
  const consentRows = await tx
    .select({
      purpose: consents.purpose,
      source: consents.source,
      noticeVersion: consents.noticeVersion,
      grantedAt: consents.grantedAt,
      withdrawnAt: consents.withdrawnAt,
    })
    .from(consents)
    .where(eq(consents.contactId, c.id))
    .orderBy(asc(consents.grantedAt));
  const visitRows = ids.length
    ? await tx
        .select({ scheduledAt: siteVisits.scheduledAt, status: siteVisits.status })
        .from(siteVisits)
        .where(inArray(siteVisits.leadId, ids))
        .orderBy(asc(siteVisits.scheduledAt))
    : [];
  const messageRows = ids.length
    ? await tx
        .select({
          template: messages.templateName,
          channel: messages.channel,
          status: messages.status,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(inArray(messages.leadId, ids))
        .orderBy(asc(messages.createdAt))
    : [];
  // M11: homes the person lists with the firm as an owner.
  const listingRows = await tx
    .select({
      kind: units.listingKind,
      status: units.status,
      society: units.society,
      locality: units.locality,
      bhk: units.bhk,
      rentPaise: units.rentPaise,
      pricePaise: units.pricePaise,
      createdAt: units.createdAt,
    })
    .from(units)
    .where(eq(units.ownerId, c.id))
    .orderBy(asc(units.createdAt));
  const leaseRows = await tx
    .select({
      asTenant: sql<boolean>`${leases.leadId} IN (SELECT id FROM leads WHERE contact_id = ${c.id})`,
      status: leases.status,
      society: units.society,
      locality: units.locality,
      startOn: leases.startOn,
      endOn: leases.endOn,
      rentPaise: leases.rentPaise,
      depositPaise: leases.depositPaise,
    })
    .from(leases)
    .innerJoin(units, eq(units.id, leases.unitId))
    .where(
      or(
        eq(leases.ownerId, c.id),
        sql`${leases.leadId} IN (SELECT id FROM leads WHERE contact_id = ${c.id})`,
      ),
    )
    .orderBy(asc(leases.startOn));
  const noteCount = ids.length
    ? ((
        await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(notes)
          .where(inArray(notes.leadId, ids))
      )[0]?.n ?? 0)
    : 0;
  return {
    generatedAt: new Date().toISOString(),
    person: {
      name: c.name,
      phone: await dec(F.phone, c.phoneEnc),
      otherPhone: await dec(F.altPhone, c.altPhoneEnc),
      email: await dec(F.email, c.emailEnc),
      pan: await dec(F.pan, c.panEnc),
      aadhaarLast4: c.aadhaarLast4,
      language: c.language,
      city: c.city,
      moreDetails: c.custom,
      firstRecorded: c.createdAt.toISOString(),
    },
    enquiries: leadRows.map((l) => ({
      stage: l.stage,
      source: l.source,
      budgetMinRupees: l.budgetMinPaise === null ? null : Number(l.budgetMinPaise / 100n),
      budgetMaxRupees: l.budgetMaxPaise === null ? null : Number(l.budgetMaxPaise / 100n),
      bhk: l.bhk,
      localities: l.localities,
      moreDetails: l.custom,
      createdAt: l.createdAt.toISOString(),
    })),
    consents: consentRows.map((x) => ({
      ...x,
      grantedAt: x.grantedAt.toISOString(),
      withdrawnAt: x.withdrawnAt?.toISOString() ?? null,
    })),
    siteVisits: visitRows.map((v) => ({ ...v, scheduledAt: v.scheduledAt.toISOString() })),
    messages: messageRows.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
    staffNotes: noteCount,
    listedHomes: listingRows.map((u) => ({
      kind: u.kind,
      status: u.status,
      society: u.society,
      locality: u.locality,
      bhk: u.bhk,
      rentRupees: u.rentPaise === null ? null : Number(u.rentPaise / 100n),
      priceRupees: u.pricePaise === null ? null : Number(u.pricePaise / 100n),
      listedAt: u.createdAt.toISOString(),
    })),
    leases: leaseRows.map((l) => ({
      role: l.asTenant ? "tenant" : "landlord",
      status: l.status,
      society: l.society,
      locality: l.locality,
      startOn: l.startOn,
      endOn: l.endOn,
      rentRupees: Number(l.rentPaise / 100n),
      depositRupees: Number(l.depositPaise / 100n),
    })),
  };
}
