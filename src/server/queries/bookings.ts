import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  bookingPayments,
  bookings,
  commissionRules,
  contacts,
  developers,
  invoiceLines,
  invoicePayments,
  invoices,
  leads,
  memberships,
  projects,
  tenantSettings,
  tenants,
  towers,
  units,
  users,
} from "@/server/db/schema";
import {
  confirmedBooking,
  getInvoice,
  getVisibleBooking,
  visibleBooking,
} from "@/server/domain/bookings";
import { stagesForBooking } from "@/server/domain/construction";
import { filesFor } from "@/server/domain/files";
import { effectiveStatus } from "@/server/domain/inventory";
import { leadVisible } from "@/server/domain/leads";
import { defineQuery } from "@/server/ops/define";
import { can, type PolicySubject } from "@/server/policy";
import { financialYear } from "@/lib/format";

const sum = (col: SQL | AnyColumn) => sql<string>`coalesce(sum(${col}), 0)::text`;
const big = (v: string | null | undefined) => BigInt(v ?? "0");

/** FY start (1 April) as yyyy-mm-dd for a label like 2026-27. */
const fyStart = (fy: string) => `${fy.slice(0, 4)}-04-01`;

async function bookingRows(tx: Tx, ctx: PolicySubject, where: SQL[]) {
  const rows = await tx
    .select({
      id: bookings.id,
      leadId: bookings.leadId,
      buyerName: contacts.name,
      projectName: projects.name,
      towerName: towers.name,
      unitNumber: units.unitNumber,
      stage: bookings.stage,
      bookedOn: bookings.bookedOn,
      agreementValuePaise: bookings.agreementValuePaise,
      commissionBps: bookings.commissionBps,
      commissionPaise: bookings.commissionPaise,
      ownerName: users.name,
      scheduled: sql<string>`(select coalesce(sum(p.amount_paise), 0)::text from booking_payments p where p.booking_id = ${bookings.id})`,
      received: sql<string>`(select coalesce(sum(p.received_paise), 0)::text from booking_payments p where p.booking_id = ${bookings.id})`,
      overdue: sql<number>`(select count(*)::int from booking_payments p where p.booking_id = ${bookings.id} and p.due_on < (now() at time zone 'Asia/Kolkata')::date and p.received_paise < p.amount_paise)`,
      invoiced: sql<string>`(select coalesce(sum(i.taxable_paise), 0)::text from invoices i where i.booking_id = ${bookings.id} and i.status <> 'cancelled' and i.status <> 'draft')`,
    })
    .from(bookings)
    .innerJoin(leads, eq(leads.id, bookings.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(projects, eq(projects.id, bookings.projectId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .leftJoin(users, eq(users.id, bookings.ownerId))
    .where(and(visibleBooking(ctx), ...where))
    .orderBy(desc(bookings.bookedOn), desc(bookings.createdAt))
    .limit(200);
  return rows.map((r) => ({
    ...r,
    scheduledPaise: big(r.scheduled),
    receivedPaise: big(r.received),
    invoicedPaise: big(r.invoiced),
  }));
}

export const bookingList = defineQuery({
  name: "bookings.list",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({
    stage: z
      .enum([
        "tentative",
        "booked",
        "agreement",
        "loan",
        "registered",
        "possession",
        "cancelled",
        "active",
        "",
      ])
      .optional(),
    q: z.string().trim().max(80).optional(),
  }),
  probe: () => ({}),
  handler: async ({ tx, ctx, input }) => {
    const where: SQL[] = [];
    if (input.stage === "active" || !input.stage) where.push(ne(bookings.stage, "cancelled"));
    else where.push(eq(bookings.stage, input.stage));
    if (input.q)
      where.push(
        or(
          ilike(contacts.name, `%${input.q}%`),
          ilike(projects.name, `%${input.q}%`),
          ilike(units.unitNumber, `%${input.q}%`),
        )!,
      );
    const rows = await bookingRows(tx, ctx, where);
    // KPIs for this financial year, over every booking the user can see.
    const fy = financialYear(new Date());
    const [k] = await tx
      .select({
        count: sql<number>`count(*)::int`,
        agreement: sum(bookings.agreementValuePaise),
        commission: sum(bookings.commissionPaise),
      })
      .from(bookings)
      .where(
        and(visibleBooking(ctx), confirmedBooking(), sql`${bookings.bookedOn} >= ${fyStart(fy)}`),
      );
    const money = can(ctx, "invoice.read")
      ? (
          await tx
            .select({
              billed: sum(invoices.totalPaise),
              settled: sql<string>`coalesce(sum((select coalesce(sum(p.amount_paise + p.tds_paise), 0) from invoice_payments p where p.invoice_id = "invoices"."id")), 0)::text`,
            })
            .from(invoices)
            .where(
              and(inArray(invoices.status, ["issued", "part_paid", "paid"]), eq(invoices.fy, fy)),
            )
        )[0]
      : null;
    const [due] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(bookingPayments)
      .innerJoin(bookings, eq(bookings.id, bookingPayments.bookingId))
      .where(
        and(
          visibleBooking(ctx),
          ne(bookings.stage, "cancelled"),
          sql`${bookingPayments.dueOn} < (now() at time zone 'Asia/Kolkata')::date`,
          sql`${bookingPayments.receivedPaise} < ${bookingPayments.amountPaise}`,
        ),
      );
    return {
      fy,
      rows,
      kpi: {
        bookings: k?.count ?? 0,
        agreementPaise: big(k?.agreement),
        commissionPaise: big(k?.commission),
        billedPaise: money ? big(money.billed) : null,
        receivablePaise: money ? big(money.billed) - big(money.settled) : null,
        overduePayments: due?.n ?? 0,
      },
      can: {
        manage: can(ctx, "booking.manage"),
        invoices: can(ctx, "invoice.read"),
        payouts: can(ctx, "channel.payout"),
        referralRewards: can(ctx, "referral.payout"),
      },
    };
  },
});
export type BookingListData = Awaited<ReturnType<typeof bookingList.run>>;

/** Choices for the new-booking form: open leads in scope, sellable units, projects, members. */
export const bookingOptions = defineQuery({
  name: "bookings.options",
  auth: "tenant",
  permission: "booking.manage",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const leadRows = await tx
      .select({ id: leads.id, name: contacts.name, ownerId: leads.ownerId })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(and(leadVisible(ctx), isNull(leads.closedAt)))
      .orderBy(desc(leads.lastActivityAt))
      .limit(300);
    const unitRows = can(ctx, "inventory.read")
      ? await tx
          .select({
            id: units.id,
            unitNumber: units.unitNumber,
            projectId: units.projectId,
            projectName: projects.name,
            towerName: towers.name,
            society: units.society,
            bhk: units.bhk,
            pricePaise: units.pricePaise,
            status: effectiveStatus,
          })
          .from(units)
          .leftJoin(projects, eq(projects.id, units.projectId))
          .leftJoin(towers, eq(towers.id, units.towerId))
          .where(
            and(
              sql`${effectiveStatus} in ('available', 'hold')`,
              or(isNull(units.projectId), isNull(projects.archivedAt)),
            ),
          )
          .orderBy(asc(projects.name), asc(towers.name), asc(units.unitNumber))
          .limit(1500)
      : [];
    const projectRows = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(isNull(projects.archivedAt))
      .orderBy(asc(projects.name));
    const members = await tx
      .select({ userId: memberships.userId, name: users.name })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.status, "active"))
      .orderBy(asc(users.name));
    return { leads: leadRows, units: unitRows, projects: projectRows, members };
  },
});
export type BookingOptions = Awaited<ReturnType<typeof bookingOptions.run>>;

export const bookingDetail = defineQuery({
  name: "bookings.get",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.bookingId }),
  handler: async ({ tx, ctx, input }) => {
    const b = await getVisibleBooking(tx, ctx, input.id);
    const [row] = await bookingRows(tx, ctx, [eq(bookings.id, b.id)]);
    const payments = await tx
      .select()
      .from(bookingPayments)
      .where(eq(bookingPayments.bookingId, b.id))
      .orderBy(asc(bookingPayments.position), asc(bookingPayments.dueOn));
    const files = await filesFor(
      tx,
      ctx.tenantId,
      "booking_payment",
      payments.map((p) => p.id),
    );
    // M45: construction stages an installment can wait on.
    const stages = await stagesForBooking(tx, b);
    const invs = await tx
      .select({
        id: invoices.id,
        number: invoices.number,
        status: invoices.status,
        invoiceDate: invoices.invoiceDate,
        taxablePaise: invoices.taxablePaise,
        totalPaise: invoices.totalPaise,
      })
      .from(invoices)
      .where(eq(invoices.bookingId, b.id))
      .orderBy(desc(invoices.createdAt));
    const [dev] = b.developerId
      ? await tx
          .select({ name: developers.name })
          .from(developers)
          .where(eq(developers.id, b.developerId))
      : [];
    const leadOk = can(ctx, "lead.read")
      ? Boolean(
          (
            await tx
              .select({ id: leads.id })
              .from(leads)
              .where(and(eq(leads.id, b.leadId), leadVisible(ctx)))
          )[0],
        )
      : false;
    const billed = invs
      .filter((i) => i.status !== "cancelled")
      .reduce((s, i) => s + i.taxablePaise, 0n);
    return {
      booking: {
        ...b,
        ...row!,
        developerName: dev?.name ?? null,
        notes: b.notes,
        cancelReason: b.cancelReason,
      },
      stages,
      payments: payments.map((p) => ({
        ...p,
        stageName: stages.find((st) => st.id === p.stageId)?.name ?? null,
        receipts: files
          .filter((f) => f.entityId === p.id)
          .map((f) => ({ id: f.id, name: f.name, contentType: f.contentType })),
      })),
      invoices: invs,
      commissionLeftPaise: b.commissionPaise - billed,
      can: {
        manage: can(ctx, "booking.manage"),
        invoice: can(ctx, "invoice.manage"),
        openLead: leadOk,
      },
    };
  },
});
export type BookingDetail = Awaited<ReturnType<typeof bookingDetail.run>>;

export const invoiceList = defineQuery({
  name: "invoices.list",
  auth: "tenant",
  permission: "invoice.read",
  input: z.object({
    status: z.enum(["draft", "issued", "part_paid", "paid", "cancelled", "open", ""]).optional(),
  }),
  probe: () => ({}),
  handler: async ({ tx, input }) => {
    const where =
      input.status === "open"
        ? inArray(invoices.status, ["issued", "part_paid"])
        : input.status
          ? eq(invoices.status, input.status)
          : undefined;
    const rows = await tx
      .select({
        id: invoices.id,
        number: invoices.number,
        status: invoices.status,
        billedName: invoices.billedName,
        invoiceDate: invoices.invoiceDate,
        dueDate: invoices.dueDate,
        totalPaise: invoices.totalPaise,
        bookingId: invoices.bookingId,
        leaseId: invoices.leaseId,
        settled: sql<string>`(select coalesce(sum(p.amount_paise + p.tds_paise), 0)::text from invoice_payments p where p.invoice_id = "invoices"."id")`,
        overdue: sql<boolean>`${invoices.status} in ('issued', 'part_paid') and ${invoices.dueDate} < (now() at time zone 'Asia/Kolkata')::date`,
      })
      .from(invoices)
      .where(where)
      .orderBy(desc(invoices.createdAt))
      .limit(300);
    return { rows: rows.map((r) => ({ ...r, settledPaise: big(r.settled) })) };
  },
});
export type InvoiceListData = Awaited<ReturnType<typeof invoiceList.run>>;

export async function loadInvoice(tx: Tx, ctx: PolicySubject & { tenantId: string }, id: string) {
  const inv = await getInvoice(tx, ctx, id);
  const lines = await tx
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, inv.id))
    .orderBy(asc(invoiceLines.position));
  const payments = await tx
    .select()
    .from(invoicePayments)
    .where(eq(invoicePayments.invoiceId, inv.id))
    .orderBy(asc(invoicePayments.receivedOn));
  const [firm] = await tx
    .select({
      name: tenants.name,
      legalName: tenantSettings.legalName,
      gstin: tenantSettings.gstin,
      stateCode: tenantSettings.stateCode,
      address: tenantSettings.address,
      city: tenantSettings.city,
      rera: tenantSettings.reraAgentNumber,
    })
    .from(tenants)
    .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
    .limit(1);
  const settledPaise = payments.reduce((s, p) => s + p.amountPaise + p.tdsPaise, 0n);
  return { invoice: inv, lines, payments, firm: firm!, settledPaise };
}

export const invoiceDetail = defineQuery({
  name: "invoices.get",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.invoiceId }),
  handler: async ({ tx, ctx, input }) => {
    const d = await loadInvoice(tx, ctx, input.id);
    return {
      ...d,
      can: { manage: can(ctx, "invoice.manage"), collections: can(ctx, "invoice.read") },
    };
  },
});
export type InvoiceDetail = Awaited<ReturnType<typeof invoiceDetail.run>>;

export const commissionRuleList = defineQuery({
  name: "commissionRules.list",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const rows = await tx
      .select({
        id: commissionRules.id,
        projectId: commissionRules.projectId,
        projectName: projects.name,
        developerId: commissionRules.developerId,
        developerName: developers.name,
        percentBps: commissionRules.percentBps,
        effectiveFrom: commissionRules.effectiveFrom,
        note: commissionRules.note,
      })
      .from(commissionRules)
      .leftJoin(projects, eq(projects.id, commissionRules.projectId))
      .leftJoin(developers, eq(developers.id, commissionRules.developerId))
      .orderBy(asc(developers.name), asc(projects.name), desc(commissionRules.effectiveFrom));
    const devs = await tx
      .select({ id: developers.id, name: developers.name })
      .from(developers)
      .orderBy(asc(developers.name));
    const projs = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(isNull(projects.archivedAt))
      .orderBy(asc(projects.name));
    return { rows, developers: devs, projects: projs, can: { manage: can(ctx, "booking.manage") } };
  },
});
export type CommissionRuleData = Awaited<ReturnType<typeof commissionRuleList.run>>;
