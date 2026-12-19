import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import {
  billingInvoiceCounters,
  billingInvoices,
  billingWebhookEvents,
  subscriptions,
} from "@/server/db/schema";
import { trialEnd } from "@/lib/billing";
import { env } from "@/server/env";

/**
 * Narrow helpers over the billing tables (ADR 0017). Every function runs in the firm's own tenant
 * transaction from withTenant(), so RLS limits it to that firm. Tenant ids passed in come from the
 * server context or a verified token, never from a client.
 */

export type Subscription = typeof subscriptions.$inferSelect;
export type BillingInvoice = typeof billingInvoices.$inferSelect;
export type NewBillingInvoice = Omit<typeof billingInvoices.$inferInsert, "number" | "fy">;

export async function getSubscription(tx: Tx): Promise<Subscription | null> {
  const [row] = await tx.select().from(subscriptions).limit(1);
  return row ?? null;
}

/** The firm's subscription, starting a 14-day trial the first time (new firms, and firms made before M10). */
export async function ensureSubscription(
  tx: Tx,
  tenantId: string,
  now = new Date(),
): Promise<Subscription> {
  await tx
    .insert(subscriptions)
    .values({
      tenantId,
      status: "trialing",
      trialEndsAt: trialEnd(now),
      pricePerSeatPaise: env().BILLING_PRICE_PER_SEAT_PAISE,
      provider: env().BILLING_PROVIDER,
    })
    .onConflictDoNothing();
  return (await getSubscription(tx))!;
}

export async function updateSubscription(
  tx: Tx,
  tenantId: string,
  patch: Partial<Omit<typeof subscriptions.$inferInsert, "tenantId">>,
) {
  await tx
    .update(subscriptions)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(subscriptions.tenantId, tenantId));
}

/**
 * Insert an invoice with the next number in Homediza's series for its financial year. The global
 * counter row stays locked by the upsert until the firm's transaction commits, so numbers never
 * repeat under concurrency. A repeated provider payment id returns the existing invoice instead.
 */
export async function insertInvoice(
  tx: Tx,
  fy: string,
  prefix: string,
  inv: NewBillingInvoice,
): Promise<BillingInvoice> {
  if (inv.providerPaymentId) {
    const [dup] = await tx
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.providerPaymentId, inv.providerPaymentId))
      .limit(1);
    if (dup) return dup;
  }
  const [c] = await tx
    .insert(billingInvoiceCounters)
    .values({ fy, lastNo: 1 })
    .onConflictDoUpdate({
      target: billingInvoiceCounters.fy,
      set: { lastNo: sql`${billingInvoiceCounters.lastNo} + 1` },
    })
    .returning({ lastNo: billingInvoiceCounters.lastNo });
  const number = `${prefix}/${fy}/${String(c!.lastNo).padStart(4, "0")}`;
  const [row] = await tx
    .insert(billingInvoices)
    .values({ ...inv, fy, number })
    .returning();
  return row!;
}

export async function listInvoices(tx: Tx) {
  return tx
    .select()
    .from(billingInvoices)
    .orderBy(desc(billingInvoices.invoiceDate), desc(billingInvoices.number))
    .limit(60);
}

/** One invoice of this firm (another firm's id reads as not found under RLS). */
export async function getInvoice(tx: Tx, id: string) {
  const [row] = await tx.select().from(billingInvoices).where(eq(billingInvoices.id, id)).limit(1);
  return row ?? null;
}

/** True the first time an event id is seen; false for a retried delivery. */
export async function firstDelivery(tx: Tx, eventId: string): Promise<boolean> {
  const rows = await tx
    .insert(billingWebhookEvents)
    .values({ id: eventId })
    .onConflictDoNothing()
    .returning({ id: billingWebhookEvents.id });
  return rows.length > 0;
}
