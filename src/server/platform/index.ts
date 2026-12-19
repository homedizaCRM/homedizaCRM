import "server-only";
import type { AuditActor } from "@/server/audit";
import { record } from "@/server/audit";
import { firmSnapshot, quote } from "@/server/billing";
import { ensureSubscription, updateSubscription } from "@/server/billing/store";
import type { PlatformContext } from "@/server/context";
import { signFirmToken, verifyFirmToken } from "@/server/crypto/firm-token";
import { withTenant } from "@/server/db/client";
import { scheduledTenantIds } from "@/server/jobs/nightly";
import { NotFoundError, ConflictError } from "@/server/ops/errors";
import { assertPlatformAdmin } from "@/server/policy";
import { billingState, type BillingPhase } from "@/lib/billing";
import { istDateKey } from "@/lib/format";

/**
 * The platform view (ADR 0017). Firms come from the server's own job schedules, and each one is read
 * in its own withTenant() transaction: plan facts only, never leads or contacts. Changes reference
 * a firm by a token this server signed for this admin, and are audited in that firm's own log.
 */

export type PlatformFirm = {
  token: string;
  name: string;
  phase: BillingPhase;
  status: string;
  seats: number;
  trialEndsAt: Date;
  paidThrough: Date | null;
  monthlyTaxablePaise: bigint;
  createdAt: Date;
};

export async function listFirms(ctx: PlatformContext): Promise<PlatformFirm[]> {
  assertPlatformAdmin(ctx);
  const now = new Date();
  const out: PlatformFirm[] = [];
  for (const tenantId of await scheduledTenantIds()) {
    const row = await withTenant({ tenantId }, async (tx) => {
      const sub = await ensureSubscription(tx, tenantId, now);
      const snap = await firmSnapshot(tx, tenantId);
      return {
        token: signFirmToken(ctx.userId, tenantId),
        name: snap.name,
        phase: billingState(sub, now).phase,
        status: sub.status,
        seats: snap.seats,
        trialEndsAt: sub.trialEndsAt,
        paidThrough: sub.currentPeriodEnd,
        monthlyTaxablePaise: quote(sub, snap).taxablePaise,
        createdAt: sub.createdAt,
      };
    });
    if (row.name) out.push(row);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function firmFrom(ctx: PlatformContext, token: string): string {
  assertPlatformAdmin(ctx);
  const tenantId = verifyFirmToken(ctx.userId, token);
  if (!tenantId) throw new NotFoundError();
  return tenantId;
}

function platformActor(ctx: PlatformContext, tenantId: string): AuditActor {
  // The admin is not a member of the firm, so the entry is a system action naming the admin.
  return {
    tenantId,
    userId: ctx.userId,
    kind: "system",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
  };
}

/** Push the trial end out by some days (counted from today if it has already ended). */
export async function extendTrial(ctx: PlatformContext, token: string, days: number) {
  const tenantId = firmFrom(ctx, token);
  const now = new Date();
  return withTenant({ tenantId }, async (tx) => {
    const sub = await ensureSubscription(tx, tenantId, now);
    if (sub.status !== "trialing") throw new ConflictError("This firm is not on a trial.");
    const from = sub.trialEndsAt > now ? sub.trialEndsAt : now;
    const trialEndsAt = new Date(from.getTime() + days * 86_400_000);
    await updateSubscription(tx, tenantId, { trialEndsAt });
    await record(tx, platformActor(ctx, tenantId), {
      action: "platform.trial_extend",
      entityType: "subscription",
      entityId: tenantId,
      before: { trialEndsAt: istDateKey(sub.trialEndsAt) },
      after: { trialEndsAt: istDateKey(trialEndsAt), days },
    });
    return { trialEndsAt };
  });
}

/** Put a firm on a free plan (pilot, partner), or take it off again. */
export async function setComped(ctx: PlatformContext, token: string, comped: boolean) {
  const tenantId = firmFrom(ctx, token);
  const now = new Date();
  return withTenant({ tenantId }, async (tx) => {
    const sub = await ensureSubscription(tx, tenantId, now);
    const status = comped ? "comped" : sub.currentPeriodEnd ? "active" : "trialing";
    if (sub.status === status) return { status };
    await updateSubscription(tx, tenantId, { status });
    await record(tx, platformActor(ctx, tenantId), {
      action: comped ? "platform.comp" : "platform.uncomp",
      entityType: "subscription",
      entityId: tenantId,
      before: { status: sub.status },
      after: { status },
    });
    return { status };
  });
}
