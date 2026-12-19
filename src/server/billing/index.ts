import "server-only";
import { and, count, eq, gte, inArray, sql } from "drizzle-orm";
import { record, type AuditActor } from "@/server/audit";
import type { TenantContext } from "@/server/context";
import { withTenant, type Tx } from "@/server/db/client";
import { memberships, notifications, tenantSettings, tenants } from "@/server/db/schema";
import { emailsFor, notify, sendAll, type PendingEmail } from "@/server/domain/notifications";
import { env } from "@/server/env";
import { serverT } from "@/server/i18n";
import { ConflictError } from "@/server/ops/errors";
import { BILLING_CONTACT_ROLES, FREE_SEAT_ROLES } from "@/server/policy";
import { addMonth, billableSeats, billingState, monthlyTaxable, SAAS_GST_BPS } from "@/lib/billing";
import { financialYear, istDateKey } from "@/lib/format";
import { invoiceTotals } from "@/lib/invoice";
import { billingProvider, type RazorpayWebhook } from "./provider";
import {
  ensureSubscription,
  firstDelivery,
  getSubscription,
  insertInvoice,
  updateSubscription,
  type BillingInvoice,
  type Subscription,
} from "./store";

/** Homediza's own invoice series prefix: HDZ/2026-27/0001. */
export const PLATFORM_INVOICE_PREFIX = "HDZ";

export type FirmSnapshot = {
  name: string;
  legalName: string | null;
  gstin: string | null;
  stateCode: string;
  address: string | null;
  city: string;
  seats: number;
};

/** What billing needs from the firm's own (RLS-bound) data: seats and its billing address. */
export async function firmSnapshot(tx: Tx, tenantId: string): Promise<FirmSnapshot> {
  const [t] = await tx
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const [s] = await tx
    .select({
      legalName: tenantSettings.legalName,
      gstin: tenantSettings.gstin,
      stateCode: tenantSettings.stateCode,
      address: tenantSettings.address,
      city: tenantSettings.city,
    })
    .from(tenantSettings)
    .limit(1);
  const byRole = await tx
    .select({ role: memberships.role, n: count() })
    .from(memberships)
    .where(eq(memberships.status, "active"))
    .groupBy(memberships.role);
  return {
    name: t?.name ?? "",
    legalName: s?.legalName ?? null,
    gstin: s?.gstin ?? null,
    stateCode: s?.stateCode ?? env().PLATFORM_STATE_CODE,
    address: s?.address ?? null,
    city: s?.city ?? "",
    seats: billableSeats(Object.fromEntries(byRole.map((r) => [r.role, r.n])), FREE_SEAT_ROLES),
  };
}

/** A month's charge for this firm today: seats × price, plus GST split by state. */
export function quote(sub: Pick<Subscription, "pricePerSeatPaise">, snap: FirmSnapshot) {
  const taxable = monthlyTaxable(snap.seats, sub.pricePerSeatPaise);
  return invoiceTotals(
    [{ amountPaise: taxable }],
    SAAS_GST_BPS,
    env().PLATFORM_STATE_CODE,
    snap.stateCode,
  );
}

/** Issue a paid invoice for one month. A repeated payment id returns the first invoice. */
export async function issuePaidInvoice(
  tx: Tx,
  a: {
    tenantId: string;
    sub: Subscription;
    snap: FirmSnapshot;
    periodStart: Date;
    periodEnd: Date;
    provider: "stub" | "razorpay";
    paymentId: string;
    now?: Date;
  },
): Promise<BillingInvoice> {
  const now = a.now ?? new Date();
  const e = env();
  const totals = quote(a.sub, a.snap);
  return insertInvoice(tx, financialYear(now), PLATFORM_INVOICE_PREFIX, {
    tenantId: a.tenantId,
    status: "paid",
    invoiceDate: istDateKey(now),
    periodStart: istDateKey(a.periodStart),
    // The period runs up to (not including) the next start date.
    periodEnd: istDateKey(new Date(a.periodEnd.getTime() - 1)),
    seats: a.snap.seats,
    pricePerSeatPaise: a.sub.pricePerSeatPaise,
    gstBps: SAAS_GST_BPS,
    taxablePaise: totals.taxablePaise,
    cgstPaise: totals.cgstPaise,
    sgstPaise: totals.sgstPaise,
    igstPaise: totals.igstPaise,
    totalPaise: totals.totalPaise,
    billedName: a.snap.legalName || a.snap.name,
    billedGstin: a.snap.gstin,
    billedStateCode: a.snap.stateCode,
    billedAddress:
      a.snap.address && a.snap.city && !a.snap.address.includes(a.snap.city)
        ? `${a.snap.address}, ${a.snap.city}`
        : a.snap.address || a.snap.city || null,
    supplierGstin: e.PLATFORM_GSTIN ?? null,
    supplierStateCode: e.PLATFORM_STATE_CODE,
    placeOfSupply: a.snap.stateCode,
    provider: a.provider,
    providerPaymentId: a.paymentId,
    paidAt: now,
  });
}

export type PayResult =
  { status: "paid"; invoiceId: string; number: string } | { status: "redirect"; url: string };

/**
 * Start (or restart) the paid plan. The stub charges at once; Razorpay returns its hosted payment
 * page and confirms by webhook. Paying during the trial starts the paid month when the trial ends.
 */
export async function payNow(
  tx: Tx,
  ctx: TenantContext,
  actor: AuditActor,
  now = new Date(),
): Promise<PayResult> {
  const sub = await ensureSubscription(tx, ctx.tenantId, now);
  const state = billingState(sub, now);
  if (state.phase === "comped") throw new ConflictError("This firm is on a free plan.");
  if (sub.status === "active" && state.phase === "active")
    throw new ConflictError("This firm is already paid up.");
  const snap = await firmSnapshot(tx, ctx.tenantId);
  const provider = billingProvider();
  const r = await provider.startCheckout({ tenantId: ctx.tenantId, seats: snap.seats });
  if (r.kind === "redirect") {
    await updateSubscription(tx, ctx.tenantId, {
      provider: provider.name,
      providerSubscriptionId: r.providerSubscriptionId,
      checkoutUrl: r.url,
      seats: snap.seats,
    });
    await record(tx, actor, {
      action: "billing.checkout",
      entityType: "subscription",
      entityId: ctx.tenantId,
      after: { seats: snap.seats, provider: provider.name },
    });
    return { status: "redirect", url: r.url };
  }
  const start = state.phase === "trial" ? sub.trialEndsAt : now;
  const end = addMonth(start);
  const inv = await issuePaidInvoice(tx, {
    tenantId: ctx.tenantId,
    sub,
    snap,
    periodStart: start,
    periodEnd: end,
    provider: provider.name,
    paymentId: r.paymentId,
    now,
  });
  await updateSubscription(tx, ctx.tenantId, {
    status: "active",
    currentPeriodEnd: end,
    seats: snap.seats,
    provider: provider.name,
    checkoutUrl: null,
  });
  await record(tx, actor, {
    action: "billing.pay",
    entityType: "subscription",
    entityId: ctx.tenantId,
    after: {
      invoice: inv.number,
      seats: snap.seats,
      totalPaise: inv.totalPaise.toString(),
      paidThrough: istDateKey(end),
    },
  });
  return { status: "paid", invoiceId: inv.id, number: inv.number };
}

/** Stop renewing. The firm keeps full use until the end of what it paid for. */
export async function cancelPlan(tx: Tx, ctx: TenantContext, actor: AuditActor) {
  const sub = await getSubscription(tx);
  if (!sub || sub.status !== "active") throw new ConflictError("There is no paid plan to cancel.");
  await updateSubscription(tx, ctx.tenantId, { status: "cancelled" });
  await record(tx, actor, {
    action: "billing.cancel",
    entityType: "subscription",
    entityId: ctx.tenantId,
    before: { status: sub.status },
    after: { status: "cancelled", paidThrough: istDateKey(sub.currentPeriodEnd ?? new Date()) },
  });
}

type Notice = "trial_ending" | "grace" | "read_only";

function noticeFor(sub: Subscription, now: Date): Notice | null {
  const s = billingState(sub, now);
  if (s.phase === "trial" && s.daysLeft !== null && s.daysLeft <= 3) return "trial_ending";
  if (s.phase === "grace") return "grace";
  if (s.phase === "read_only") return "read_only";
  return null;
}

export type BillingSweep = { renewed: number; notices: number; seatsChanged: boolean };

/**
 * One firm's nightly billing pass, inside its own tenant transaction. The tenant id comes from the
 * job schedule the server wrote when the firm was created, never from a request.
 */
export async function billingSweep(tenantId: string, now = new Date()): Promise<BillingSweep> {
  const out: BillingSweep = { renewed: 0, notices: 0, seatsChanged: false };
  const mails: PendingEmail[] = [];
  const t = serverT();
  await withTenant({ tenantId }, async (tx) => {
    // Firms made before M10 start their trial here too.
    let sub = await ensureSubscription(tx, tenantId, now);
    const snap = await firmSnapshot(tx, tenantId);
    const actor: AuditActor = { tenantId, userId: null, kind: "system", requestId: "billing" };
    // Keep the seat count current; Razorpay bills new seats from the next cycle.
    if (snap.seats !== sub.seats) {
      out.seatsChanged = true;
      if (sub.provider === "razorpay" && sub.providerSubscriptionId)
        await billingProvider().updateSeats(sub.providerSubscriptionId, snap.seats);
      await updateSubscription(tx, tenantId, { seats: snap.seats });
    }
    // The stub renews itself, as an auto-debit would.
    if (
      sub.provider === "stub" &&
      env().BILLING_PROVIDER === "stub" &&
      sub.status === "active" &&
      sub.currentPeriodEnd &&
      sub.currentPeriodEnd <= now
    ) {
      const charge = await billingProvider().chargeRenewal();
      if (charge) {
        const start = sub.currentPeriodEnd;
        const end = addMonth(start);
        const inv = await issuePaidInvoice(tx, {
          tenantId,
          sub: sub,
          snap,
          periodStart: start,
          periodEnd: end,
          provider: "stub",
          paymentId: charge.paymentId,
          now,
        });
        await updateSubscription(tx, tenantId, { currentPeriodEnd: end });
        await record(tx, actor, {
          action: "billing.renew",
          entityType: "subscription",
          entityId: tenantId,
          after: { invoice: inv.number, seats: snap.seats, paidThrough: istDateKey(end) },
        });
        out.renewed++;
        sub = (await getSubscription(tx))!;
      }
    }
    // Remind the firm's billing contacts once per notice (in-app and by email).
    const notice = noticeFor(sub, now);
    if (!notice) return;
    const [seen] = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.kind, "billing"),
          sql`${notifications.data}->>'notice' = ${notice}`,
          gte(notifications.createdAt, new Date(now.getTime() - 20 * 86_400_000)),
        ),
      )
      .limit(1);
    if (seen) return;
    const people = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(
        and(
          eq(memberships.status, "active"),
          inArray(memberships.role, [...BILLING_CONTACT_ROLES]),
        ),
      );
    const ids = people.map((p) => p.userId);
    const detail = t(`billing.notice.${notice}`);
    await notify(tx, tenantId, ids, "billing", null, { notice, detail });
    mails.push(
      ...(await emailsFor(
        tx,
        tenantId,
        ids,
        t("billing.notice.subject"),
        (link) => `${detail}\n\n${t("billing.notice.open")} ${link}`,
        "/settings/billing",
      )),
    );
    out.notices += ids.length ? 1 : 0;
  });
  await sendAll(mails);
  return out;
}

/**
 * Apply a verified Razorpay webhook. The firm comes from `notes.tenant_id`, which our server wrote
 * when it created the provider subscription and which arrives inside the HMAC-signed body. Inside
 * that firm's transaction the provider subscription id must also match the one we stored, so a
 * signed event for one firm can never change another. Retried deliveries are ignored.
 */
export async function applyRazorpayEvent(
  evt: RazorpayWebhook,
  eventId: string,
  now = new Date(),
): Promise<{ applied: boolean }> {
  const entity = evt.payload.subscription?.entity;
  const tenantId = entity?.notes?.tenant_id;
  if (!entity || !tenantId) return { applied: false };
  const actor: AuditActor = { tenantId, userId: null, kind: "webhook", requestId: evt.event };
  return withTenant({ tenantId }, async (tx) => {
    const sub = await getSubscription(tx);
    if (!sub || sub.providerSubscriptionId !== entity.id) return { applied: false };
    if (!(await firstDelivery(tx, eventId))) return { applied: false };
    if (evt.event === "subscription.charged" || evt.event === "subscription.activated") {
      const payment = evt.payload.payment?.entity;
      const start = entity.current_start ? new Date(entity.current_start * 1000) : now;
      const end = entity.current_end ? new Date(entity.current_end * 1000) : addMonth(start);
      const snap = await firmSnapshot(tx, tenantId);
      // Bill the seats Razorpay actually charged for.
      const charged = { ...snap, seats: entity.quantity ?? sub.seats };
      let invoice: string | null = null;
      if (payment) {
        const inv = await issuePaidInvoice(tx, {
          tenantId,
          sub,
          snap: charged,
          periodStart: start,
          periodEnd: end,
          provider: "razorpay",
          paymentId: payment.id,
          now,
        });
        invoice = inv.number;
      }
      await updateSubscription(tx, tenantId, {
        status: "active",
        currentPeriodEnd: end,
        checkoutUrl: null,
        seats: charged.seats,
      });
      await record(tx, actor, {
        action: "billing.payment",
        entityType: "subscription",
        entityId: tenantId,
        after: { invoice, seats: charged.seats, paidThrough: istDateKey(end) },
      });
      return { applied: true };
    }
    const status =
      evt.event === "subscription.pending" || evt.event === "subscription.halted"
        ? ("past_due" as const)
        : evt.event === "subscription.cancelled" || evt.event === "subscription.completed"
          ? ("cancelled" as const)
          : null;
    if (!status) return { applied: false };
    await updateSubscription(tx, tenantId, { status });
    await record(tx, actor, {
      action: "billing.status",
      entityType: "subscription",
      entityId: tenantId,
      before: { status: sub.status },
      after: { status },
    });
    return { applied: true };
  });
}
