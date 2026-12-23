import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  bookings,
  contacts,
  developers,
  invoiceFollowups,
  invoicePayments,
  invoices,
  leads,
  leases,
  projects,
  tenants,
  tenantSettings,
  towers,
  units,
  users,
  resaleDeals,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { PolicySubject } from "@/server/policy";
import { confirmedBooking, getInvoice, visibleBooking } from "./bookings";
import { notify } from "./notifications";
import {
  AGEING_BUCKETS,
  ageingBucket,
  daysPastDue,
  emptyBuckets,
  FOLLOWUP_RETENTION_DAYS,
  type AgeingBucket,
} from "@/lib/collections";
import { financialYear, istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";

type Subject = PolicySubject & { tenantId: string };

const OPEN = ["issued", "part_paid"] as const;
const big = (v: string | null | undefined) => BigInt(v ?? "0");
const settledSql = sql<string>`(select coalesce(sum(p.amount_paise + p.tds_paise), 0)::text from invoice_payments p where p.invoice_id = "invoices"."id")`;

/** "2026-04-01" for any day in FY 2026-27. */
export function fyStart(today: string) {
  return `${financialYear(today).slice(0, 4)}-04-01`;
}

/** Who an invoice is owed by: its developer, or (leases, one-off bills) the name it is billed to. */
export function partyKey(developerId: string | null, billedName: string) {
  return developerId ? `d:${developerId}` : `n:${billedName.trim().toLowerCase()}`;
}

/** The latest follow-up note of each invoice. */
async function latestFollowups(tx: Tx, invoiceIds: string[]) {
  if (!invoiceIds.length) return new Map<string, FollowupRow>();
  const rows = await tx
    .selectDistinctOn([invoiceFollowups.invoiceId], {
      invoiceId: invoiceFollowups.invoiceId,
      id: invoiceFollowups.id,
      note: invoiceFollowups.note,
      promisedOn: invoiceFollowups.promisedOn,
      nextOn: invoiceFollowups.nextOn,
      createdAt: invoiceFollowups.createdAt,
      byName: users.name,
    })
    .from(invoiceFollowups)
    .leftJoin(users, eq(users.id, invoiceFollowups.createdBy))
    .where(inArray(invoiceFollowups.invoiceId, invoiceIds))
    .orderBy(invoiceFollowups.invoiceId, desc(invoiceFollowups.createdAt));
  return new Map(rows.map((r) => [r.invoiceId, r]));
}
type FollowupRow = {
  invoiceId: string;
  id: string;
  note: string;
  promisedOn: string | null;
  nextOn: string | null;
  createdAt: Date;
  byName: string | null;
};

/** Open invoices with their balance, age and latest follow-up. */
async function openInvoices(tx: Tx, today: string, developerId?: string) {
  const rows = await tx
    .select({
      id: invoices.id,
      number: invoices.number,
      status: invoices.status,
      billedName: invoices.billedName,
      developerId: invoices.developerId,
      bookingId: invoices.bookingId,
      leaseId: invoices.leaseId,
      invoiceDate: invoices.invoiceDate,
      dueDate: invoices.dueDate,
      totalPaise: invoices.totalPaise,
      settled: settledSql,
    })
    .from(invoices)
    .where(
      and(
        inArray(invoices.status, [...OPEN]),
        developerId ? eq(invoices.developerId, developerId) : undefined,
      ),
    )
    .orderBy(asc(invoices.dueDate), asc(invoices.number))
    .limit(1000);
  const follow = await latestFollowups(
    tx,
    rows.map((r) => r.id),
  );
  return rows.map((r) => {
    const days = daysPastDue(r.dueDate, today);
    const f = follow.get(r.id) ?? null;
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      billedName: r.billedName,
      developerId: r.developerId,
      bookingId: r.bookingId,
      leaseId: r.leaseId,
      invoiceDate: r.invoiceDate,
      dueDate: r.dueDate,
      totalPaise: r.totalPaise,
      balancePaise: r.totalPaise - big(r.settled),
      daysPastDue: Math.max(0, days),
      bucket: ageingBucket(days),
      party: partyKey(r.developerId, r.billedName),
      followup: f
        ? {
            note: f.note,
            promisedOn: f.promisedOn,
            nextOn: f.nextOn,
            at: f.createdAt,
            by: f.byName,
            due: !!f.nextOn && f.nextOn <= today,
          }
        : null,
    };
  });
}

/** Brokerage earned on confirmed bookings (and lease sides) that is not on an invoice yet. */
async function unbilled(tx: Tx, ctx: Subject) {
  const invoicedFor = sql<string>`(select coalesce(sum(i.taxable_paise), 0)::text from invoices i where i.booking_id = "bookings"."id" and i.status <> 'cancelled')`;
  const b = await tx
    .select({
      id: bookings.id,
      bookedOn: bookings.bookedOn,
      stage: bookings.stage,
      commissionPaise: bookings.commissionPaise,
      invoiced: invoicedFor,
      buyerName: contacts.name,
      developerName: developers.name,
      projectName: projects.name,
      towerName: towers.name,
      unitNumber: units.unitNumber,
    })
    .from(bookings)
    .innerJoin(leads, eq(leads.id, bookings.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(developers, eq(developers.id, bookings.developerId))
    .leftJoin(projects, eq(projects.id, bookings.projectId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(
      and(
        confirmedBooking(),
        visibleBooking(ctx),
        sql`${bookings.commissionPaise} > ${invoicedFor}::bigint`,
      ),
    )
    .orderBy(asc(bookings.bookedOn))
    .limit(300);
  const sideInvoiced = (side: "owner" | "tenant") =>
    sql<string>`(select coalesce(sum(i.taxable_paise), 0)::text from invoices i where i.lease_id = "leases"."id" and i.lease_side = ${side} and i.status <> 'cancelled')`;
  const l = await tx
    .select({
      id: leases.id,
      startOn: leases.startOn,
      owner: leases.brokerageOwnerPaise,
      tenant: leases.brokerageTenantPaise,
      ownerInvoiced: sideInvoiced("owner"),
      tenantInvoiced: sideInvoiced("tenant"),
      projectName: projects.name,
      unitNumber: units.unitNumber,
    })
    .from(leases)
    .innerJoin(units, eq(units.id, leases.unitId))
    .leftJoin(projects, eq(projects.id, units.projectId))
    .where(ne(leases.status, "cancelled"))
    .orderBy(asc(leases.startOn))
    .limit(300);
  const leaseRows = l.flatMap((r) =>
    (
      [
        ["owner", r.owner - big(r.ownerInvoiced)],
        ["tenant", r.tenant - big(r.tenantInvoiced)],
      ] as const
    )
      .filter(([, left]) => left > 0n)
      .map(([side, left]) => ({
        leaseId: r.id,
        side,
        startOn: r.startOn,
        unit: [r.projectName, r.unitNumber].filter(Boolean).join(" · "),
        leftPaise: left,
      })),
  );
  // M46: resale deals' brokerage, seller's and buyer's side.
  const dealInvoiced = (side: "seller" | "buyer") =>
    sql<string>`(select coalesce(sum(i.taxable_paise), 0)::text from invoices i where i.resale_deal_id = "resale_deals"."id" and i.resale_side = ${side} and i.status <> 'cancelled')`;
  const rd = await tx
    .select({
      id: resaleDeals.id,
      tokenOn: resaleDeals.tokenOn,
      seller: resaleDeals.brokerageSellerPaise,
      buyer: resaleDeals.brokerageBuyerPaise,
      sellerInvoiced: dealInvoiced("seller"),
      buyerInvoiced: dealInvoiced("buyer"),
      society: units.society,
      unitNumber: units.unitNumber,
    })
    .from(resaleDeals)
    .innerJoin(units, eq(units.id, resaleDeals.unitId))
    .where(ne(resaleDeals.status, "cancelled"))
    .orderBy(asc(resaleDeals.tokenOn))
    .limit(300);
  const resaleRows = rd.flatMap((r) =>
    (
      [
        ["seller", r.seller - big(r.sellerInvoiced)],
        ["buyer", r.buyer - big(r.buyerInvoiced)],
      ] as const
    )
      .filter(([, left]) => left > 0n)
      .map(([side, left]) => ({
        dealId: r.id,
        side,
        tokenOn: r.tokenOn,
        unit: [r.society, r.unitNumber].filter(Boolean).join(" · "),
        leftPaise: left,
      })),
  );
  return {
    resale: resaleRows,
    bookings: b.map((r) => ({
      bookingId: r.id,
      bookedOn: r.bookedOn,
      stage: r.stage,
      buyerName: r.buyerName,
      developerName: r.developerName,
      unit: [r.projectName, r.towerName, r.unitNumber].filter(Boolean).join(" · "),
      earnedPaise: r.commissionPaise,
      leftPaise: r.commissionPaise - big(r.invoiced),
    })),
    leases: leaseRows,
  };
}

/** TDS deducted by payers: this financial year's total and the certificates still awaited. */
async function tdsSummary(tx: Tx, today: string) {
  const from = fyStart(today);
  const [fy] = await tx
    .select({
      tds: sql<string>`coalesce(sum(${invoicePayments.tdsPaise}), 0)::text`,
      received: sql<string>`coalesce(sum(${invoicePayments.amountPaise}), 0)::text`,
    })
    .from(invoicePayments)
    .where(gte(invoicePayments.receivedOn, from));
  const awaiting = await tx
    .select({
      paymentId: invoicePayments.id,
      invoiceId: invoices.id,
      number: invoices.number,
      billedName: invoices.billedName,
      receivedOn: invoicePayments.receivedOn,
      tdsPaise: invoicePayments.tdsPaise,
    })
    .from(invoicePayments)
    .innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
    .where(and(sql`${invoicePayments.tdsPaise} > 0`, isNull(invoicePayments.tdsCertificateOn)))
    .orderBy(asc(invoicePayments.receivedOn))
    .limit(200);
  return {
    fy: financialYear(today),
    tdsThisYearPaise: big(fy?.tds),
    collectedThisYearPaise: big(fy?.received),
    awaiting,
    awaitingPaise: awaiting.reduce((s, a) => s + a.tdsPaise, 0n),
  };
}

export type Party = {
  key: string;
  developerId: string | null;
  name: string;
  invoices: number;
  buckets: Record<AgeingBucket, bigint>;
  totalPaise: bigint;
  overduePaise: bigint;
  nextOn: string | null;
};

/** Everything on the Collections tab. Invoice staff only (the query checks invoice.read). */
export async function collectionsView(tx: Tx, ctx: Subject, now = new Date()) {
  const today = istDateKey(now);
  const open = await openInvoices(tx, today);
  const parties = new Map<string, Party>();
  for (const r of open) {
    const p = parties.get(r.party) ?? {
      key: r.party,
      developerId: r.developerId,
      name: r.billedName,
      invoices: 0,
      buckets: emptyBuckets(),
      totalPaise: 0n,
      overduePaise: 0n,
      nextOn: null,
    };
    p.invoices++;
    p.buckets[r.bucket] += r.balancePaise;
    p.totalPaise += r.balancePaise;
    if (r.bucket !== "notDue") p.overduePaise += r.balancePaise;
    const next = r.followup?.nextOn ?? null;
    if (next && (!p.nextOn || next < p.nextOn)) p.nextOn = next;
    parties.set(r.party, p);
  }
  const totals = emptyBuckets();
  for (const r of open) totals[r.bucket] += r.balancePaise;
  const outstandingPaise = AGEING_BUCKETS.reduce((s, b) => s + totals[b], 0n);
  const toBill = await unbilled(tx, ctx);
  const unbilledPaise =
    toBill.bookings.reduce((s, b) => s + b.leftPaise, 0n) +
    toBill.leases.reduce((s, l) => s + l.leftPaise, 0n) +
    toBill.resale.reduce((s, r) => s + r.leftPaise, 0n);
  return {
    today,
    totals,
    outstandingPaise,
    overduePaise: outstandingPaise - totals.notDue,
    unbilledPaise,
    parties: [...parties.values()].sort((a, b) =>
      b.overduePaise === a.overduePaise
        ? Number(b.totalPaise - a.totalPaise)
        : b.overduePaise > a.overduePaise
          ? 1
          : -1,
    ),
    invoices: open.sort((a, b) => b.daysPastDue - a.daysPastDue),
    unbilled: toBill,
    tds: await tdsSummary(tx, today),
  };
}

// ---- Follow-up notes ------------------------------------------------------------------------------

const optDate = z
  .union([z.iso.date(), z.literal("")])
  .transform((v) => v || null)
  .nullable()
  .optional();

export const followupInput = z.object({
  invoiceId: z.uuid(),
  note: z
    .string()
    .trim()
    .min(2, "Write what was said, e.g. Spoke to accounts, payment next week.")
    .max(500)
    .pipe(noAadhaar),
  promisedOn: optDate,
  nextOn: optDate,
});

/** A note on chasing an open invoice: what was said, a promised date, when to call again. */
export async function addFollowup(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof followupInput>,
  now = new Date(),
) {
  const inv = await getInvoice(tx, ctx, input.invoiceId);
  if (inv.status !== "issued" && inv.status !== "part_paid")
    throw new ValidationError("Follow-ups are for issued invoices that are not fully paid.");
  const today = istDateKey(now);
  if (input.nextOn && input.nextOn < today)
    throw new ValidationError("Pick today or a later day to follow up.", {
      nextOn: ["Pick today or later."],
    });
  const id = uuidv7();
  await tx.insert(invoiceFollowups).values({
    id,
    tenantId: ctx.tenantId,
    invoiceId: inv.id,
    note: input.note,
    promisedOn: input.promisedOn ?? null,
    nextOn: input.nextOn ?? null,
    createdBy: ctx.userId,
  });
  // The note itself stays out of the audit diff: it is free text about a named payer.
  await record(tx, actor, {
    action: "invoice.followup",
    entityType: "invoice",
    entityId: inv.id,
    after: {
      followupId: id,
      promisedOn: input.promisedOn ?? null,
      nextOn: input.nextOn ?? null,
    },
  });
  return { id };
}

/** All follow-up notes on one invoice, newest first. */
export async function followupsFor(tx: Tx, ctx: Subject, invoiceId: string) {
  const inv = await getInvoice(tx, ctx, invoiceId);
  return tx
    .select({
      id: invoiceFollowups.id,
      note: invoiceFollowups.note,
      promisedOn: invoiceFollowups.promisedOn,
      nextOn: invoiceFollowups.nextOn,
      createdAt: invoiceFollowups.createdAt,
      byName: users.name,
    })
    .from(invoiceFollowups)
    .leftJoin(users, eq(users.id, invoiceFollowups.createdBy))
    .where(eq(invoiceFollowups.invoiceId, inv.id))
    .orderBy(desc(invoiceFollowups.createdAt))
    .limit(50);
}

// ---- TDS certificates ----------------------------------------------------------------------------

export const tdsCertificateInput = z.object({
  paymentId: z.uuid(),
  receivedOn: z.union([z.iso.date(), z.null()]),
});

/** Mark (or unmark) the payer's TDS certificate for one payment as received. */
export async function setTdsCertificate(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof tdsCertificateInput>,
  now = new Date(),
) {
  const [p] = await tx
    .select()
    .from(invoicePayments)
    .where(eq(invoicePayments.id, input.paymentId))
    .limit(1);
  if (!p) throw new NotFoundError();
  await getInvoice(tx, ctx, p.invoiceId);
  if (p.tdsPaise <= 0n) throw new ValidationError("No TDS was deducted on this payment.");
  if (input.receivedOn && input.receivedOn > istDateKey(now))
    throw new ValidationError("The date can't be in the future.");
  await tx
    .update(invoicePayments)
    .set({ tdsCertificateOn: input.receivedOn })
    .where(eq(invoicePayments.id, p.id));
  await record(tx, actor, {
    action: "invoice.tds_certificate",
    entityType: "invoice",
    entityId: p.invoiceId,
    before: { paymentId: p.id, tdsCertificateOn: p.tdsCertificateOn },
    after: { paymentId: p.id, tdsCertificateOn: input.receivedOn },
  });
  return { ok: true };
}

// ---- Statement of account (one developer) ---------------------------------------------------------

/**
 * What one developer owes: open invoices, plus invoices and payments of the last 12 months, with
 * totals and ageing. Invoice staff only.
 */
export async function partyStatement(tx: Tx, developerId: string, now = new Date()) {
  const today = istDateKey(now);
  const [dev] = await tx.select().from(developers).where(eq(developers.id, developerId)).limit(1);
  if (!dev) throw new NotFoundError();
  const since = new Date(now);
  since.setFullYear(since.getFullYear() - 1);
  const sinceKey = istDateKey(since);
  const rows = await tx
    .select({
      id: invoices.id,
      number: invoices.number,
      status: invoices.status,
      invoiceDate: invoices.invoiceDate,
      dueDate: invoices.dueDate,
      totalPaise: invoices.totalPaise,
      settled: settledSql,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.developerId, dev.id),
        isNotNull(invoices.number),
        ne(invoices.status, "cancelled"),
        sql`(${invoices.status} in ('issued', 'part_paid') or ${invoices.invoiceDate} >= ${sinceKey})`,
      ),
    )
    .orderBy(asc(invoices.invoiceDate), asc(invoices.number))
    .limit(500);
  const ids = rows.map((r) => r.id);
  const payments = ids.length
    ? await tx
        .select({
          invoiceId: invoicePayments.invoiceId,
          receivedOn: invoicePayments.receivedOn,
          amountPaise: invoicePayments.amountPaise,
          tdsPaise: invoicePayments.tdsPaise,
          mode: invoicePayments.mode,
          reference: invoicePayments.reference,
        })
        .from(invoicePayments)
        .where(inArray(invoicePayments.invoiceId, ids))
        .orderBy(asc(invoicePayments.receivedOn))
    : [];
  const buckets = emptyBuckets();
  const lines = rows.map((r) => {
    const balance = r.totalPaise - big(r.settled);
    const days = daysPastDue(r.dueDate, today);
    if (balance > 0n) buckets[ageingBucket(days)] += balance;
    return {
      id: r.id,
      number: r.number ?? "",
      invoiceDate: r.invoiceDate,
      dueDate: r.dueDate,
      totalPaise: r.totalPaise,
      balancePaise: balance,
      daysPastDue: balance > 0n ? Math.max(0, days) : 0,
    };
  });
  const [firm] = await tx
    .select({
      name: tenants.name,
      legalName: tenantSettings.legalName,
      gstin: tenantSettings.gstin,
      address: tenantSettings.address,
      city: tenantSettings.city,
    })
    .from(tenants)
    .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
    .limit(1);
  const numberOf = new Map(lines.map((l) => [l.id, l.number]));
  return {
    today,
    since: sinceKey,
    firm: firm ?? { name: "", legalName: null, gstin: null, address: null, city: null },
    party: { id: dev.id, name: dev.name, gstin: dev.gstin },
    lines,
    payments: payments.map((p) => ({ ...p, number: numberOf.get(p.invoiceId) ?? "" })),
    buckets,
    invoicedPaise: lines.reduce((s, l) => s + l.totalPaise, 0n),
    receivedPaise: payments.reduce((s, p) => s + p.amountPaise, 0n),
    tdsPaise: payments.reduce((s, p) => s + p.tdsPaise, 0n),
    balancePaise: lines.reduce((s, l) => s + l.balancePaise, 0n),
  };
}
export type PartyStatement = Awaited<ReturnType<typeof partyStatement>>;

// ---- Follow-up reminders and retention ------------------------------------------------------------

/**
 * Remind whoever wrote the latest follow-up note on an open invoice when its next follow-up day
 * comes (once per note). The notification names only the invoice number.
 */
export async function collectionNudges(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const today = istDateKey(now);
    const due = await tx
      .select({
        id: invoiceFollowups.id,
        invoiceId: invoiceFollowups.invoiceId,
        createdBy: invoiceFollowups.createdBy,
        number: invoices.number,
      })
      .from(invoiceFollowups)
      .innerJoin(invoices, eq(invoices.id, invoiceFollowups.invoiceId))
      .where(
        and(
          lte(invoiceFollowups.nextOn, today),
          isNull(invoiceFollowups.remindedAt),
          inArray(invoices.status, [...OPEN]),
          sql`not exists (select 1 from invoice_followups n where n.invoice_id = ${invoiceFollowups.invoiceId} and n.created_at > ${invoiceFollowups.createdAt})`,
        ),
      )
      .limit(500);
    for (const f of due) {
      await notify(tx, tenantId, [f.createdBy], "collection_followup", null, {
        invoiceId: f.invoiceId,
        detail: f.number,
      });
      await tx
        .update(invoiceFollowups)
        .set({ remindedAt: now })
        .where(eq(invoiceFollowups.id, f.id));
    }
    return { followups: due.length };
  });
}

/** Retention: notes on paid or cancelled invoices go two years after they were written. */
export async function pruneInvoiceFollowups(tx: Tx, now = new Date()) {
  const cutoff = new Date(now.getTime() - FOLLOWUP_RETENTION_DAYS * 86_400_000);
  const gone = await tx
    .delete(invoiceFollowups)
    .where(
      and(
        sql`${invoiceFollowups.createdAt} < ${cutoff}`,
        sql`exists (select 1 from invoices i where i.id = ${invoiceFollowups.invoiceId} and i.status in ('paid', 'cancelled'))`,
      ),
    )
    .returning({ id: invoiceFollowups.id });
  return gone.length;
}
