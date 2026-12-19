import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "@/server/env";

/**
 * How a firm's payment is taken. The stub succeeds at once (development and the demo). Razorpay
 * uses Subscriptions: one plan for one seat for one month, `quantity` = seats, paid on Razorpay's
 * hosted page (short_url), so no third-party script runs on our pages and the CSP stays strict.
 * Card and UPI details never touch HomedizaCRM.
 */
export type CheckoutResult =
  | { kind: "paid"; paymentId: string }
  | { kind: "redirect"; url: string; providerSubscriptionId: string };

export interface BillingProvider {
  readonly name: "stub" | "razorpay";
  startCheckout(a: { tenantId: string; seats: number }): Promise<CheckoutResult>;
  /** Change seats from the next renewal. */
  updateSeats(providerSubscriptionId: string, seats: number): Promise<void>;
  /** The stub renews itself nightly; Razorpay renews and tells us by webhook. */
  chargeRenewal(): Promise<{ paymentId: string } | null>;
}

const stub: BillingProvider = {
  name: "stub",
  async startCheckout() {
    return { kind: "paid", paymentId: `stub_${randomUUID()}` };
  },
  async updateSeats() {},
  async chargeRenewal() {
    return { paymentId: `stub_${randomUUID()}` };
  },
};

const RAZORPAY_API = "https://api.razorpay.com/v1";

async function razorpayFetch(path: string, init: { method: string; body?: unknown }) {
  const e = env();
  const auth = Buffer.from(`${e.RAZORPAY_KEY_ID}:${e.RAZORPAY_KEY_SECRET}`).toString("base64");
  const res = await fetch(`${RAZORPAY_API}${path}`, {
    method: init.method,
    headers: { authorization: `Basic ${auth}`, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(10_000),
  });
  // Never echo the response body: it can carry customer details.
  if (!res.ok)
    throw new Error(`razorpay ${init.method} ${path.split("/")[1]} failed: ${res.status}`);
  return res.json() as Promise<unknown>;
}

const createdSubscription = z.object({ id: z.string().min(1), short_url: z.url() });

const razorpay: BillingProvider = {
  name: "razorpay",
  async startCheckout({ tenantId, seats }) {
    const r = createdSubscription.parse(
      await razorpayFetch("/subscriptions", {
        method: "POST",
        body: {
          plan_id: env().RAZORPAY_PLAN_ID,
          quantity: Math.max(1, seats),
          // Ten years of monthly charges; the firm can cancel any time.
          total_count: 120,
          customer_notify: 1,
          // Only for reconciliation in Razorpay's dashboard. Webhooks find the firm by subscription id.
          notes: { tenant_id: tenantId },
        },
      }),
    );
    return { kind: "redirect", url: r.short_url, providerSubscriptionId: r.id };
  },
  async updateSeats(providerSubscriptionId, seats) {
    await razorpayFetch(`/subscriptions/${encodeURIComponent(providerSubscriptionId)}`, {
      method: "PATCH",
      body: { quantity: Math.max(1, seats), schedule_change_at: "cycle_end" },
    });
  },
  async chargeRenewal() {
    return null;
  },
};

export function billingProvider(): BillingProvider {
  return env().BILLING_PROVIDER === "razorpay" ? razorpay : stub;
}

/** Razorpay signs the raw webhook body with HMAC-SHA256 (hex) using the webhook secret. */
export function verifyRazorpaySignature(rawBody: string, signature: string | null): boolean {
  return razorpaySignatureOk(env().RAZORPAY_WEBHOOK_SECRET, rawBody, signature);
}

export function razorpaySignatureOk(
  secret: string | undefined,
  rawBody: string,
  signature: string | null,
): boolean {
  if (!secret || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The parts of a Razorpay subscription webhook we use. Everything else is ignored. */
export const razorpayWebhook = z.object({
  event: z.string(),
  payload: z.object({
    subscription: z
      .object({
        entity: z.object({
          id: z.string(),
          status: z.string(),
          /** Written by our server when it created the subscription; signed with the payload. */
          notes: z.object({ tenant_id: z.uuid() }).partial().optional(),
          quantity: z.number().int().positive().optional(),
          current_start: z.number().int().nullable().optional(),
          current_end: z.number().int().nullable().optional(),
        }),
      })
      .optional(),
    payment: z
      .object({ entity: z.object({ id: z.string(), amount: z.number().int().nonnegative() }) })
      .optional(),
  }),
});
export type RazorpayWebhook = z.infer<typeof razorpayWebhook>;
