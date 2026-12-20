import "server-only";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import {
  bookings,
  channelPartnerPayouts,
  channelPartnerProfiles,
  channelPartnerRegistrations,
  memberships,
  tenantSettings,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import {
  DEFAULT_PAYOUT_BPS,
  DEFAULT_PROTECTION_DAYS,
  EXTEND_DAYS,
  MAX_PAYOUT_BPS,
  PROTECTION_DAYS,
  RERA_AGENT_PATTERN,
  payoutFor,
  type RegistrationState,
} from "@/lib/channel-partners";
import { formatBps, parsePercent } from "@/lib/pricing";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";
import { notify } from "./notifications";

const DAY_MS = 86_400_000;
const str = (v: bigint | null) => (v === null ? null : v.toString());

// ---- Firm setting ---------------------------------------------------------------------------------

export async function protectionDays(tx: Tx): Promise<number> {
  const [s] = await tx
    .select({ days: tenantSettings.partnerProtectionDays })
    .from(tenantSettings)
    .limit(1);
  return s?.days ?? DEFAULT_PROTECTION_DAYS;
}

export const channelSettingsInput = z.object({
  protectionDays: z.coerce
    .number()
    .int()
    .refine((d) => (PROTECTION_DAYS as readonly number[]).includes(d), "Pick a number of days."),
});

export async function saveChannelSettings(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  input: z.output<typeof channelSettingsInput>,
) {
  const before = await protectionDays(tx);
  await tx
    .insert(tenantSettings)
    .values({ tenantId, partnerProtectionDays: input.protectionDays })
    .onConflictDoUpdate({
      target: tenantSettings.tenantId,
      set: { partnerProtectionDays: input.protectionDays },
    });
  if (before !== input.protectionDays)
    await record(tx, actor, {
      action: "settings.update",
      entityType: "tenant_settings",
      entityId: tenantId,
      before: { partnerProtectionDays: before },
      after: { partnerProtectionDays: input.protectionDays },
    });
  return { protectionDays: input.protectionDays };
}

// ---- Partner profiles -----------------------------------------------------------------------------

const payoutPercent = z
  .string()
  .trim()
  .max(10)
  .transform((v, c) => {
    const p = parsePercent(v);
    if (p === null || p > MAX_PAYOUT_BPS) {
      c.addIssue({ code: "custom", message: "Enter a rate like 1 or 1.5 (up to 5 %)." });
      return z.NEVER;
    }
    return p;
  });

export const profileInput = z.object({
  userId: z.uuid(),
  firmName: z.string().trim().min(1, "Enter the partner's business name.").max(120).pipe(noAadhaar),
  reraNumber: z
    .string()
    .trim()
    .max(40)
    .refine((v) => !v || RERA_AGENT_PATTERN.test(v), "Use letters, digits and / . _ - only.")
    .transform((v) => v || null),
  payoutPercent,
});

/** A channel partner member of this firm, or not found. */
async function partnerMember(tx: Tx, userId: string) {
  const [m] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.role, "channel_partner")));
  if (!m) throw new NotFoundError();
  return m;
}

export async function saveProfile(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  input: z.output<typeof profileInput>,
) {
  await partnerMember(tx, input.userId);
  const [before] = await tx
    .select()
    .from(channelPartnerProfiles)
    .where(eq(channelPartnerProfiles.userId, input.userId));
  const values = {
    firmName: input.firmName,
    reraNumber: input.reraNumber,
    payoutBps: input.payoutPercent,
    updatedBy: actor.userId,
  };
  await tx
    .insert(channelPartnerProfiles)
    .values({ tenantId, userId: input.userId, ...values })
    .onConflictDoUpdate({
      target: [channelPartnerProfiles.tenantId, channelPartnerProfiles.userId],
      set: values,
    });
  const view = (v: { firmName: string; reraNumber: string | null; payoutBps: number }) => ({
    firmName: v.firmName,
    reraNumber: v.reraNumber,
    payoutBps: v.payoutBps,
  });
  await record(tx, actor, {
    action: before ? "channel_partner.update" : "channel_partner.create",
    entityType: "membership",
    entityId: input.userId,
    before: before ? view(before) : undefined,
    after: view(values),
  });
  return { userId: input.userId };
}

// ---- Registrations --------------------------------------------------------------------------------

/**
 * Called when a channel partner registers a buyer (in the same transaction as the lead). The claim
 * is protected for the firm's number of days.
 */
export async function registerBuyer(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  p: { leadId: string; contactId: string; partnerUserId: string },
  now = new Date(),
) {
  const days = await protectionDays(tx);
  const id = uuidv7();
  const protectedUntil = new Date(now.getTime() + days * DAY_MS);
  await tx.insert(channelPartnerRegistrations).values({
    id,
    tenantId,
    leadId: p.leadId,
    contactId: p.contactId,
    partnerUserId: p.partnerUserId,
    registeredAt: now,
    protectedUntil,
  });
  await record(tx, actor, {
    action: "channel_registration.create",
    entityType: "lead",
    entityId: p.leadId,
    after: { registrationId: id, partnerUserId: p.partnerUserId, protectedUntil, days },
  });
  return { id, protectedUntil };
}

type Registration = typeof channelPartnerRegistrations.$inferSelect;

/** Where a registration stands. `booked` and `lost` come from the caller's joins. */
export function registrationState(
  r: Pick<Registration, "releasedAt" | "protectedUntil">,
  o: { booked: boolean; lost: boolean },
  now = new Date(),
): RegistrationState {
  if (r.releasedAt) return "released";
  if (o.booked) return "booked";
  if (o.lost) return "lost";
  return r.protectedUntil < now ? "expired" : "protected";
}

async function getRegistration(tx: Tx, id: string) {
  const [r] = await tx
    .select()
    .from(channelPartnerRegistrations)
    .where(eq(channelPartnerRegistrations.id, id))
    .for("update");
  if (!r) throw new NotFoundError();
  return r;
}

export const releaseInput = z.object({
  id: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(2, "Say why, e.g. the buyer came to us first.")
    .max(300)
    .pipe(noAadhaar),
});

/** Staff end a partner's claim (no payout from now on). Payouts already created are kept. */
export async function releaseRegistration(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof releaseInput>,
  now = new Date(),
) {
  const r = await getRegistration(tx, input.id);
  if (r.releasedAt) throw new ValidationError("This registration is already released.");
  await tx
    .update(channelPartnerRegistrations)
    .set({ releasedAt: now, releasedBy: actor.userId, releaseReason: input.reason })
    .where(eq(channelPartnerRegistrations.id, r.id));
  await record(tx, actor, {
    action: "channel_registration.release",
    entityType: "lead",
    entityId: r.leadId,
    before: { registrationId: r.id, protectedUntil: r.protectedUntil },
    after: { registrationId: r.id, releasedAt: now, reason: input.reason },
  });
  return { id: r.id };
}

/** Staff give a partner more time: EXTEND_DAYS from the later of today and the current end. */
export async function extendRegistration(tx: Tx, actor: AuditActor, id: string, now = new Date()) {
  const r = await getRegistration(tx, id);
  if (r.releasedAt) throw new ValidationError("This registration was released.");
  const from = r.protectedUntil > now ? r.protectedUntil : now;
  const protectedUntil = new Date(from.getTime() + EXTEND_DAYS * DAY_MS);
  await tx
    .update(channelPartnerRegistrations)
    .set({ protectedUntil })
    .where(eq(channelPartnerRegistrations.id, r.id));
  await record(tx, actor, {
    action: "channel_registration.extend",
    entityType: "lead",
    entityId: r.leadId,
    before: { registrationId: r.id, protectedUntil: r.protectedUntil },
    after: { registrationId: r.id, protectedUntil },
  });
  return { id: r.id, protectedUntil };
}

/** Lead merges move the merged buyer's registrations to the surviving buyer (before it is deleted). */
export async function moveRegistrations(tx: Tx, fromContactId: string, toContactId: string) {
  await tx
    .update(channelPartnerRegistrations)
    .set({ contactId: toContactId })
    .where(eq(channelPartnerRegistrations.contactId, fromContactId));
}

// ---- Payouts --------------------------------------------------------------------------------------

/**
 * A confirmed booking by a protected buyer creates the partner's payout. The buyer is matched by
 * person, not lead, so a booking on a later direct enquiry still counts. The first registration
 * that was live on the booking date wins. Runs at most once per booking.
 */
export async function payoutForBooking(tx: Tx, actor: AuditActor, bookingId: string) {
  const [b] = await tx
    .select({
      id: bookings.id,
      stage: bookings.stage,
      bookedOn: bookings.bookedOn,
      agreementValuePaise: bookings.agreementValuePaise,
      contactId: sql<string>`(SELECT l.contact_id FROM leads l WHERE l.id = "bookings"."lead_id")`,
    })
    .from(bookings)
    .where(eq(bookings.id, bookingId));
  if (!b || b.stage === "tentative" || b.stage === "cancelled") return null;
  // The booking day in IST, inclusive at both ends.
  const dayStart = sql`(${b.bookedOn}::date)::timestamp AT TIME ZONE 'Asia/Kolkata'`;
  const dayEnd = sql`(${b.bookedOn}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'`;
  const [reg] = await tx
    .select()
    .from(channelPartnerRegistrations)
    .where(
      and(
        eq(channelPartnerRegistrations.contactId, b.contactId),
        isNull(channelPartnerRegistrations.releasedAt),
        sql`${channelPartnerRegistrations.registeredAt} < ${dayEnd}`,
        sql`${channelPartnerRegistrations.protectedUntil} >= ${dayStart}`,
      ),
    )
    .orderBy(asc(channelPartnerRegistrations.registeredAt))
    .limit(1);
  if (!reg) return null;
  const [profile] = await tx
    .select({
      payoutBps: channelPartnerProfiles.payoutBps,
      firmName: channelPartnerProfiles.firmName,
    })
    .from(channelPartnerProfiles)
    .where(eq(channelPartnerProfiles.userId, reg.partnerUserId));
  const bps = profile?.payoutBps ?? DEFAULT_PAYOUT_BPS;
  const id = uuidv7();
  const amountPaise = payoutFor(b.agreementValuePaise, bps);
  const [created] = await tx
    .insert(channelPartnerPayouts)
    .values({
      id,
      tenantId: actor.tenantId,
      bookingId: b.id,
      registrationId: reg.id,
      partnerUserId: reg.partnerUserId,
      payoutBps: bps,
      amountPaise,
    })
    .onConflictDoNothing()
    .returning({ id: channelPartnerPayouts.id });
  if (!created) return null;
  await record(tx, actor, {
    action: "channel_payout.create",
    entityType: "booking",
    entityId: b.id,
    after: {
      payoutId: id,
      registrationId: reg.id,
      partnerUserId: reg.partnerUserId,
      payoutBps: bps,
      amountPaise: str(amountPaise),
    },
  });
  await notify(tx, actor.tenantId, [reg.partnerUserId], "partner_payout", null, {
    payoutId: id,
    detail: formatBps(bps),
  });
  return { id };
}

/** A changed agreement value changes a payout that is still due. */
export async function repriceBookingPayout(
  tx: Tx,
  actor: AuditActor,
  bookingId: string,
  agreementValuePaise: bigint,
) {
  const [p] = await tx
    .select()
    .from(channelPartnerPayouts)
    .where(
      and(eq(channelPartnerPayouts.bookingId, bookingId), eq(channelPartnerPayouts.status, "due")),
    );
  if (!p) return;
  const amountPaise = payoutFor(agreementValuePaise, p.payoutBps);
  if (amountPaise === p.amountPaise) return;
  await tx
    .update(channelPartnerPayouts)
    .set({ amountPaise })
    .where(eq(channelPartnerPayouts.id, p.id));
  await record(tx, actor, {
    action: "channel_payout.update",
    entityType: "booking",
    entityId: bookingId,
    before: { payoutId: p.id, amountPaise: str(p.amountPaise) },
    after: { payoutId: p.id, amountPaise: str(amountPaise), via: "booking" },
  });
}

/** A cancelled booking cancels its unpaid payout; a paid one stays on record. */
export async function cancelBookingPayout(
  tx: Tx,
  actor: AuditActor,
  bookingId: string,
  now = new Date(),
) {
  const rows = await tx
    .update(channelPartnerPayouts)
    .set({ status: "cancelled", cancelledAt: now })
    .where(
      and(eq(channelPartnerPayouts.bookingId, bookingId), eq(channelPartnerPayouts.status, "due")),
    )
    .returning({ id: channelPartnerPayouts.id });
  for (const r of rows)
    await record(tx, actor, {
      action: "channel_payout.cancel",
      entityType: "booking",
      entityId: bookingId,
      before: { payoutId: r.id, status: "due" },
      after: { payoutId: r.id, status: "cancelled", via: "booking" },
    });
}

async function getPayout(tx: Tx, id: string) {
  const [p] = await tx
    .select()
    .from(channelPartnerPayouts)
    .where(eq(channelPartnerPayouts.id, id))
    .for("update");
  if (!p) throw new NotFoundError();
  return p;
}

export const markPaidInput = z.object({
  id: z.uuid(),
  paidOn: z.iso.date(),
  reference: z
    .string()
    .trim()
    .max(60)
    .regex(/^[A-Za-z0-9 /._-]*$/, "Use the UTR or cheque number only.")
    .transform((v) => v || null),
});

export async function markPayoutPaid(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof markPaidInput>,
) {
  const p = await getPayout(tx, input.id);
  if (p.status !== "due") throw new ValidationError("Only a payout that is due can be paid.");
  await tx
    .update(channelPartnerPayouts)
    .set({ status: "paid", paidOn: input.paidOn, reference: input.reference, paidBy: actor.userId })
    .where(eq(channelPartnerPayouts.id, p.id));
  await record(tx, actor, {
    action: "channel_payout.paid",
    entityType: "booking",
    entityId: p.bookingId,
    before: { payoutId: p.id, status: p.status },
    after: {
      payoutId: p.id,
      status: "paid",
      paidOn: input.paidOn,
      reference: input.reference,
      amountPaise: str(p.amountPaise),
    },
  });
  return { id: p.id };
}

export const payoutRateInput = z.object({ id: z.uuid(), payoutPercent });

/** Change the rate of a payout that is still due (an agreed one-off rate). */
export async function setPayoutRate(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof payoutRateInput>,
) {
  const p = await getPayout(tx, input.id);
  if (p.status !== "due") throw new ValidationError("Only a payout that is due can change.");
  const [b] = await tx
    .select({ agreementValuePaise: bookings.agreementValuePaise })
    .from(bookings)
    .where(eq(bookings.id, p.bookingId));
  if (!b) throw new NotFoundError();
  const amountPaise = payoutFor(b.agreementValuePaise, input.payoutPercent);
  await tx
    .update(channelPartnerPayouts)
    .set({ payoutBps: input.payoutPercent, amountPaise })
    .where(eq(channelPartnerPayouts.id, p.id));
  await record(tx, actor, {
    action: "channel_payout.update",
    entityType: "booking",
    entityId: p.bookingId,
    before: { payoutId: p.id, payoutBps: p.payoutBps, amountPaise: str(p.amountPaise) },
    after: { payoutId: p.id, payoutBps: input.payoutPercent, amountPaise: str(amountPaise) },
  });
  return { id: p.id };
}

/** Partners' business names, for lists. */
export async function partnerFirms(tx: Tx, userIds: string[]) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Map<string, string>();
  const rows = await tx
    .select({ userId: channelPartnerProfiles.userId, firmName: channelPartnerProfiles.firmName })
    .from(channelPartnerProfiles)
    .where(inArray(channelPartnerProfiles.userId, ids));
  return new Map(rows.map((r) => [r.userId, r.firmName]));
}
