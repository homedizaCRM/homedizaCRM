import "server-only";
import { randomBytes, randomInt } from "node:crypto";
import { and, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptOptional, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  bookings,
  contacts,
  leadProjects,
  leads,
  notes,
  pipelineStages,
  projects,
  referralRewards,
  referrals,
  referrers,
  tenantSettings,
  tenants,
  units,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import type { ConsentPurpose } from "@/lib/lead-options";
import { maskEmail, maskPhone } from "@/lib/phone";
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  DEFAULT_REWARD_PAISE,
  MAX_REWARD_PAISE,
  REWARD_KINDS,
  firstName,
  normaliseCode,
  type RewardKind,
  type RewardStatus,
} from "@/lib/referrals";
import { slaDueAt } from "@/lib/sla";
import { uuidv7 } from "@/lib/uuid";
import { freeText, noAadhaar } from "@/lib/validation";
import {
  addActivity,
  contactFields,
  contactHashes,
  ensureDefaultPipeline,
  findDuplicateContacts,
  getVisibleLead,
  insertContact,
  leadAuditView,
  leadVisible,
  recordConsents,
} from "./leads";
import { notify } from "./notifications";
import { membersWith, routeLead } from "./routing";

/**
 * M38 referral rewards. A buyer (any lead's contact) gets a short code and a private link. A friend
 * who fills the link's form becomes a new lead tagged to that buyer; staff can also type the code
 * on a lead. When a referred lead's booking is confirmed, the firm's reward is recorded as earned
 * (one per booking), cancelled with the booking, and marked paid by Accounts.
 *
 * Friends the firm already knows (same phone or email) do not earn a reward: an open lead gets a
 * note that they enquired again, otherwise a new lead is made without the referral.
 */

type Ctx = PolicySubject & { tenantId: string };
const TOKEN = { table: "referrers", column: "token" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---- Settings -------------------------------------------------------------------------------------

export async function referralSettings(tx: Tx) {
  const [s] = await tx
    .select({
      enabled: tenantSettings.referralEnabled,
      kind: tenantSettings.referralRewardKind,
      amountPaise: tenantSettings.referralRewardPaise,
      note: tenantSettings.referralRewardNote,
    })
    .from(tenantSettings)
    .limit(1);
  return {
    enabled: s?.enabled ?? true,
    kind: (s?.kind ?? "cash") as RewardKind,
    amountPaise: s?.amountPaise ?? DEFAULT_REWARD_PAISE,
    note: s?.note ?? null,
  };
}

export const referralSettingsInput = z
  .object({
    enabled: z.boolean(),
    kind: z.enum(REWARD_KINDS),
    /** Rupees, whole. */
    amountRupees: z.coerce
      .number()
      .int("Whole rupees only.")
      .min(0, "Cannot be below ₹0.")
      .max(Number(MAX_REWARD_PAISE / 100n), "At most ₹10 L."),
    note: freeText(80).optional().nullable(),
  })
  .superRefine((v, c) => {
    if (v.kind === "gift" && !v.note)
      c.addIssue({ code: "custom", path: ["note"], message: "Say what the gift is." });
  });

export async function setReferralSettings(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  input: z.output<typeof referralSettingsInput>,
) {
  const before = await referralSettings(tx);
  const next = {
    referralEnabled: input.enabled,
    referralRewardKind: input.kind,
    referralRewardPaise: BigInt(input.amountRupees) * 100n,
    referralRewardNote: input.note?.length ? input.note : null,
  };
  await tx.update(tenantSettings).set(next).where(eq(tenantSettings.tenantId, tenantId));
  await record(tx, actor, {
    action: "settings.referral",
    entityType: "tenant_settings",
    entityId: tenantId,
    before: { ...before, amountPaise: before.amountPaise.toString() },
    after: {
      enabled: next.referralEnabled,
      kind: next.referralRewardKind,
      amountPaise: next.referralRewardPaise.toString(),
      note: next.referralRewardNote,
    },
  });
  return { ok: true };
}

// ---- Links and codes ------------------------------------------------------------------------------

export function newReferralToken(tenantId: string) {
  return `${tenantId}.${randomBytes(18).toString("base64url")}`;
}

export function referralTokenTenant(token: string): string | null {
  const [tenant, secret, ...rest] = token.split(".");
  if (rest.length || !tenant || !secret || !UUID.test(tenant) || !/^[\w-]{20,40}$/.test(secret))
    return null;
  return tenant;
}

const tokenHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `referral:${token}`);

export const referralUrl = (appUrl: string, token: string) =>
  new URL(`/r/${token}`, appUrl).toString();

function newCode() {
  let c = "";
  for (let i = 0; i < CODE_LENGTH; i++) c += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return c;
}

async function freeCode(tx: Tx): Promise<string> {
  for (let i = 0; i < 12; i++) {
    const c = newCode();
    const [taken] = await tx
      .select({ id: referrers.id })
      .from(referrers)
      .where(eq(referrers.code, c))
      .limit(1);
    if (!taken) return c;
  }
  throw new ValidationError("Could not make a code. Try again.");
}

async function linkOf(
  tx: Tx,
  tenantId: string,
  r: { tokenEnc: string | null; revokedAt: Date | null },
) {
  if (r.revokedAt) return null;
  return decryptOptional(tx, tenantId, TOKEN, r.tokenEnc);
}

/**
 * The lead's buyer as a referrer: their code and link, made on first use. A switched-off link is
 * replaced by a new one (the code stays, so codes already given out still work).
 */
export async function ensureReferrer(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  leadId: string,
  appUrl: string,
) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const [c] = await tx
    .select({ anonymizedAt: contacts.anonymizedAt })
    .from(contacts)
    .where(eq(contacts.id, lead.contactId));
  if (!c || c.anonymizedAt) throw new NotFoundError();
  if (!(await referralSettings(tx)).enabled)
    throw new ValidationError("Referrals are switched off for the firm.");
  const [existing] = await tx
    .select()
    .from(referrers)
    .where(eq(referrers.contactId, lead.contactId))
    .limit(1);
  if (existing && !existing.revokedAt) {
    const token = await linkOf(tx, ctx.tenantId, existing);
    if (token)
      return { referrerId: existing.id, code: existing.code, url: referralUrl(appUrl, token) };
  }
  const token = newReferralToken(ctx.tenantId);
  const values = {
    tokenHash: tokenHash(ctx.tenantId, token),
    tokenEnc: await encryptField(tx, ctx.tenantId, TOKEN, token),
    revokedAt: null,
  };
  let id: string;
  let code: string;
  if (existing) {
    id = existing.id;
    code = existing.code;
    await tx.update(referrers).set(values).where(eq(referrers.id, id));
  } else {
    id = uuidv7();
    code = await freeCode(tx);
    await tx.insert(referrers).values({
      id,
      tenantId: ctx.tenantId,
      contactId: lead.contactId,
      leadId: lead.id,
      code,
      createdBy: ctx.userId,
      ...values,
    });
  }
  await record(tx, actor, {
    action: existing ? "referral.relink" : "referral.link",
    entityType: "referrer",
    entityId: id,
    after: { leadId: lead.id, code },
  });
  return { referrerId: id, code, url: referralUrl(appUrl, token) };
}

/** Switch a referrer's link off. Their code keeps working for staff; a new link can be made. */
export async function revokeReferrer(tx: Tx, ctx: Ctx, actor: AuditActor, referrerId: string) {
  const [r] = await tx.select().from(referrers).where(eq(referrers.id, referrerId)).limit(1);
  if (!r) throw new NotFoundError();
  await getVisibleLead(tx, ctx, r.leadId);
  if (r.revokedAt) return { id: r.id };
  await tx
    .update(referrers)
    .set({ revokedAt: new Date(), tokenEnc: null })
    .where(eq(referrers.id, r.id));
  await record(tx, actor, {
    action: "referral.revoke",
    entityType: "referrer",
    entityId: r.id,
    after: { revoked: true },
  });
  return { id: r.id };
}

/** Erasure: the person's link stops working and is not kept. */
export async function eraseReferrer(tx: Tx, contactId: string, now = new Date()) {
  const rows = await tx
    .update(referrers)
    .set({ revokedAt: sql`coalesce(${referrers.revokedAt}, ${now})`, tokenEnc: null })
    .where(eq(referrers.contactId, contactId))
    .returning({ id: referrers.id });
  return rows.length;
}

// ---- Tagging a lead -------------------------------------------------------------------------------

async function insertReferral(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  r: { id: string; code: string; contactId: string },
  leadId: string,
  via: "link" | "staff",
) {
  const [referrerName] = await tx
    .select({ name: contacts.name })
    .from(contacts)
    .where(eq(contacts.id, r.contactId));
  const id = uuidv7();
  await tx.insert(referrals).values({
    id,
    tenantId,
    referrerId: r.id,
    leadId,
    via,
    createdBy: actor.userId,
  });
  await addActivity(tx, tenantId, leadId, actor.userId, "referral", {
    code: r.code,
    via,
    referrer: referrerName?.name ?? "",
  });
  await record(tx, actor, {
    action: "referral.attach",
    entityType: "lead",
    entityId: leadId,
    after: { referrerId: r.id, code: r.code, via },
  });
  return id;
}

export const attachInput = z.object({
  leadId: z.uuid(),
  code: z.string().trim().min(4).max(12),
});

/** Staff typed a buyer's code on a lead: tie the lead to them (and reward a booking already made). */
export async function attachReferral(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof attachInput>,
) {
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  const code = normaliseCode(input.code);
  const bad = () =>
    new ValidationError("No buyer has that code.", { code: ["Check the 6-letter code."] });
  if (!code) throw bad();
  const [r] = await tx.select().from(referrers).where(eq(referrers.code, code)).limit(1);
  if (!r) throw bad();
  if (r.contactId === lead.contactId)
    throw new ValidationError("A buyer cannot refer themselves.", {
      code: ["This is the buyer's own code."],
    });
  const [already] = await tx
    .select({ id: referrals.id })
    .from(referrals)
    .where(eq(referrals.leadId, lead.id))
    .limit(1);
  if (already) throw new ValidationError("This lead already has a referrer.");
  const id = await insertReferral(tx, ctx.tenantId, actor, r, lead.id, "staff");
  // A booking made before the code was added still earns the reward.
  const booked = await tx
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(eq(bookings.leadId, lead.id), notInArray(bookings.stage, ["tentative", "cancelled"])),
    );
  for (const b of booked) await rewardForBooking(tx, actor, b.id);
  return { id };
}

/** Untie a lead from its referrer (a mistake). Not once a reward is earned or paid. */
export async function removeReferral(tx: Tx, ctx: Ctx, actor: AuditActor, leadId: string) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const [ref] = await tx.select().from(referrals).where(eq(referrals.leadId, lead.id)).limit(1);
  if (!ref) throw new NotFoundError();
  const [live] = await tx
    .select({ id: referralRewards.id })
    .from(referralRewards)
    .where(
      and(
        eq(referralRewards.referralId, ref.id),
        notInArray(referralRewards.status, ["cancelled"]),
      ),
    )
    .limit(1);
  if (live)
    throw new ValidationError("A reward is recorded for this referral. Cancel the reward first.");
  await tx.delete(referrals).where(eq(referrals.id, ref.id));
  await record(tx, actor, {
    action: "referral.remove",
    entityType: "lead",
    entityId: lead.id,
    before: { referrerId: ref.referrerId, via: ref.via },
  });
  return { id: lead.id };
}

// ---- Public page and form -------------------------------------------------------------------------

async function referrerForToken(tx: Tx, tenantId: string, token: string) {
  const [r] = await tx
    .select({
      id: referrers.id,
      code: referrers.code,
      contactId: referrers.contactId,
      leadId: referrers.leadId,
      name: contacts.name,
      anonymizedAt: contacts.anonymizedAt,
    })
    .from(referrers)
    .innerJoin(contacts, eq(contacts.id, referrers.contactId))
    .where(and(eq(referrers.tokenHash, tokenHash(tenantId, token)), isNull(referrers.revokedAt)))
    .limit(1);
  return r && !r.anonymizedAt ? r : null;
}

/** What the public page shows: the firm and the referrer's first name. Null when the link is off. */
export async function referralPage(token: string) {
  const tenantId = referralTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    if (!(await referralSettings(tx)).enabled) return null;
    const r = await referrerForToken(tx, tenantId, token);
    if (!r) return null;
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    return { firmName: firm?.name ?? "", referrer: firstName(r.name) };
  });
}

export const submitReferralInput = z.object({
  token: z.string().min(10).max(120),
  name: z.string().trim().min(2, "Enter your name.").max(120).pipe(noAadhaar),
  phone: z.string().trim().min(8, "Enter your mobile number.").max(24),
  email: z.string().trim().max(200).optional().nullable(),
  message: freeText(500).optional().nullable(),
  consentContact: z.literal(true, { message: "Please agree so we can contact you." }),
  consentWhatsapp: z.boolean().default(false),
  consentMarketing: z.boolean().default(false),
  /** Honeypot: people never fill it. */
  website: z.string().max(200).optional(),
});

type Meta = { ip: string | null; userAgent: string | null; requestId: string | null };

/**
 * A friend filled the referral form. The firm comes only from the link. The answer is the same
 * whatever happened, so the page never tells anyone whether a number is already known.
 */
export async function submitReferral(
  input: z.output<typeof submitReferralInput>,
  meta: Meta,
  now = new Date(),
): Promise<{ ok: true }> {
  const tenantId = referralTokenTenant(input.token);
  const gone = () => new ValidationError("This link no longer works.");
  if (!tenantId) throw gone();
  const c = contactFields.safeParse({
    name: input.name,
    phone: input.phone,
    email: input.email || null,
  });
  if (!c.success) {
    const path = String(c.error.issues[0]?.path[0] ?? "phone");
    throw new ValidationError(c.error.issues[0]?.message ?? "Check your details.", {
      [path]: [c.error.issues[0]?.message ?? "Check this."],
    });
  }
  if (input.website) return { ok: true };
  const contact = c.data;
  return withTenant({ tenantId }, async (tx) => {
    if (!(await referralSettings(tx)).enabled) throw gone();
    const r = await referrerForToken(tx, tenantId, input.token);
    if (!r) throw gone();
    const actor: AuditActor = { tenantId, userId: null, kind: "system", ...meta };
    const sourceName = `Referral ${r.code}`;
    const dupes = await findDuplicateContacts(tx, contactHashes(tenantId, contact));
    // The buyer filled their own form: nothing to do.
    if (dupes.includes(r.contactId)) return { ok: true as const };
    if (dupes.length) {
      const [open] = await tx
        .select({ id: leads.id, ownerId: leads.ownerId })
        .from(leads)
        .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
        .where(
          and(
            inArray(leads.contactId, dupes),
            isNull(leads.deletedAt),
            eq(pipelineStages.category, "open"),
          ),
        )
        .orderBy(desc(leads.createdAt))
        .limit(1);
      if (open) {
        await addActivity(tx, tenantId, open.id, null, "re_enquiry", {
          channel: "referral",
          sourceName,
        });
        if (input.message)
          await tx.insert(notes).values({
            id: uuidv7(),
            tenantId,
            leadId: open.id,
            authorId: null,
            body: input.message,
          });
        await notify(tx, tenantId, [open.ownerId], "re_enquiry", open.id, { channel: "referral" });
        await record(tx, actor, {
          action: "lead.re_enquiry",
          entityType: "lead",
          entityId: open.id,
          after: { channel: "referral", code: r.code },
        });
        return { ok: true as const };
      }
    }

    const purposes: ConsentPurpose[] = ["servicing"];
    if (input.consentWhatsapp) purposes.push("whatsapp");
    if (input.consentMarketing) purposes.push("marketing");
    let contactId = dupes[0] ?? null;
    if (!contactId) {
      contactId = await insertContact(tx, tenantId, null, contact);
      await record(tx, actor, {
        action: "contact.create",
        entityType: "contact",
        entityId: contactId,
        after: {
          name: contact.name,
          phone: contact.phone ? maskPhone(contact.phone) : null,
          email: contact.email ? maskEmail(contact.email) : null,
          consent: purposes,
          consentSource: "form",
        },
      });
    }
    await recordConsents(
      tx,
      tenantId,
      contactId,
      null,
      { source: "form", purposes },
      { via: "referral", code: r.code },
    );

    // The agent who looks after the referring buyer gets the friend, else the usual routing.
    const [refLead] = await tx
      .select({ ownerId: leads.ownerId })
      .from(leads)
      .where(eq(leads.id, r.leadId));
    let ownerId: string | null = null;
    let routedBy = "referrer";
    if (refLead?.ownerId && (await membersWith(tx, "lead.update")).includes(refLead.ownerId))
      ownerId = refLead.ownerId;
    else {
      const d = await routeLead(tx, {
        channel: null,
        source: "referral",
        sourceId: null,
        projectIds: [],
        localities: [],
        contactId: dupes[0] ?? null,
      });
      ownerId = d.ownerId;
      routedBy = d.reason;
    }
    const [settings] = await tx.select().from(tenantSettings).limit(1);
    const pipeline = await ensureDefaultPipeline(tx, tenantId);
    const stage = pipeline.stages.find((s) => s.category === "open") ?? pipeline.stages[0]!;
    const leadId = uuidv7();
    const values = {
      id: leadId,
      tenantId,
      contactId,
      pipelineId: stage.pipelineId,
      stageId: stage.id,
      ownerId,
      createdBy: null,
      source: "referral" as const,
      subSource: sourceName,
      budgetMinPaise: null,
      budgetMaxPaise: null,
      purpose: "buy" as const,
      bhk: [] as number[],
      localities: [] as string[],
      tags: [] as string[],
      firstResponseDueAt: slaDueAt(now, settings?.firstResponseMinutes ?? 15, {
        startMinute: settings?.workdayStartMinute ?? 540,
        endMinute: settings?.workdayEndMinute ?? 1260,
      }),
    };
    await tx.insert(leads).values(values);
    // The referring buyer's projects are a good first guess for the friend.
    const theirProjects = await tx
      .select({ projectId: leadProjects.projectId })
      .from(leadProjects)
      .where(eq(leadProjects.leadId, r.leadId))
      .limit(3);
    if (theirProjects.length)
      await tx
        .insert(leadProjects)
        .values(theirProjects.map((p) => ({ tenantId, leadId, projectId: p.projectId })));
    await addActivity(tx, tenantId, leadId, null, "inbound", {
      channel: "referral",
      sourceName,
      routedBy,
    });
    if (input.message)
      await tx
        .insert(notes)
        .values({ id: uuidv7(), tenantId, leadId, authorId: null, body: input.message });
    await record(tx, actor, {
      action: "lead.create",
      entityType: "lead",
      entityId: leadId,
      after: {
        contactId,
        ...leadAuditView(values),
        projectIds: theirProjects.map((p) => p.projectId),
        channel: "referral",
        routedBy,
      },
    });
    // Only friends new to the firm count as the buyer's referral.
    if (!dupes.length) await insertReferral(tx, tenantId, actor, r, leadId, "link");
    await notify(tx, tenantId, [ownerId], "lead_assigned", leadId, { channel: "referral" });
    return { ok: true as const };
  });
}

// ---- Rewards --------------------------------------------------------------------------------------

/** A referred lead's booking is confirmed: record the firm's reward (once per booking). */
export async function rewardForBooking(tx: Tx, actor: AuditActor, bookingId: string) {
  const [b] = await tx
    .select({ id: bookings.id, stage: bookings.stage, leadId: bookings.leadId })
    .from(bookings)
    .where(eq(bookings.id, bookingId));
  if (!b || b.stage === "tentative" || b.stage === "cancelled") return null;
  const [ref] = await tx
    .select({
      id: referrals.id,
      referrerId: referrals.referrerId,
      anonymizedAt: contacts.anonymizedAt,
    })
    .from(referrals)
    .innerJoin(referrers, eq(referrers.id, referrals.referrerId))
    .innerJoin(contacts, eq(contacts.id, referrers.contactId))
    .where(eq(referrals.leadId, b.leadId))
    .limit(1);
  if (!ref || ref.anonymizedAt) return null;
  const s = await referralSettings(tx);
  if (!s.enabled) return null;
  const id = uuidv7();
  const [created] = await tx
    .insert(referralRewards)
    .values({
      id,
      tenantId: actor.tenantId,
      referralId: ref.id,
      referrerId: ref.referrerId,
      bookingId: b.id,
      kind: s.kind,
      amountPaise: s.kind === "cash" ? s.amountPaise : 0n,
      note: s.kind === "gift" ? s.note : null,
    })
    .onConflictDoNothing()
    .returning({ id: referralRewards.id });
  if (!created) return null;
  await record(tx, actor, {
    action: "referral_reward.earn",
    entityType: "referral_reward",
    entityId: id,
    after: {
      bookingId: b.id,
      referrerId: ref.referrerId,
      kind: s.kind,
      amountPaise: (s.kind === "cash" ? s.amountPaise : 0n).toString(),
    },
  });
  return { id };
}

/** The booking was cancelled: an unpaid reward goes with it (a paid one stays as it was). */
export async function cancelBookingReward(tx: Tx, actor: AuditActor, bookingId: string) {
  const rows = await tx
    .update(referralRewards)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelReason: "Booking cancelled" })
    .where(and(eq(referralRewards.bookingId, bookingId), eq(referralRewards.status, "earned")))
    .returning({ id: referralRewards.id });
  for (const r of rows)
    await record(tx, actor, {
      action: "referral_reward.cancel",
      entityType: "referral_reward",
      entityId: r.id,
      before: { status: "earned" },
      after: { status: "cancelled", reason: "booking_cancelled" },
    });
  return rows.length;
}

export const payRewardInput = z.object({
  rewardId: z.uuid(),
  paidOn: z.iso.date(),
  reference: freeText(80).optional().nullable(),
});

export async function payReward(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof payRewardInput>,
  now = new Date(),
) {
  const [r] = await tx
    .select()
    .from(referralRewards)
    .where(eq(referralRewards.id, input.rewardId))
    .limit(1);
  if (!r) throw new NotFoundError();
  if (r.status !== "earned") throw new ValidationError("Only an earned reward can be marked paid.");
  // Noon IST on the day paid; not in the future.
  const paidAt = new Date(`${input.paidOn}T12:00:00+05:30`);
  if (paidAt.getTime() > now.getTime() + 86_400_000)
    throw new ValidationError("The paid date cannot be in the future.", {
      paidOn: ["Pick today or an earlier day."],
    });
  await tx
    .update(referralRewards)
    .set({
      status: "paid",
      paidAt,
      paidBy: actor.userId,
      paidRef: input.reference?.length ? input.reference : null,
    })
    .where(eq(referralRewards.id, r.id));
  await record(tx, actor, {
    action: "referral_reward.pay",
    entityType: "referral_reward",
    entityId: r.id,
    before: { status: r.status },
    after: { status: "paid", paidOn: input.paidOn, hasReference: !!input.reference },
  });
  return { id: r.id };
}

export const cancelRewardInput = z.object({
  rewardId: z.uuid(),
  reason: z.string().trim().min(2, "Say why.").max(200).pipe(noAadhaar),
});

export async function cancelReward(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof cancelRewardInput>,
) {
  const [r] = await tx
    .select()
    .from(referralRewards)
    .where(eq(referralRewards.id, input.rewardId))
    .limit(1);
  if (!r) throw new NotFoundError();
  if (r.status !== "earned") throw new ValidationError("Only an unpaid reward can be cancelled.");
  await tx
    .update(referralRewards)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelReason: input.reason })
    .where(eq(referralRewards.id, r.id));
  await record(tx, actor, {
    action: "referral_reward.cancel",
    entityType: "referral_reward",
    entityId: r.id,
    before: { status: r.status },
    after: { status: "cancelled", reason: input.reason },
  });
  return { id: r.id };
}

// ---- Reading --------------------------------------------------------------------------------------

/** Rewards for Accounts: everything the firm owes or paid, newest first. Names only, no numbers. */
export async function rewardsList(tx: Tx, status?: RewardStatus) {
  const rows = await tx
    .select({
      id: referralRewards.id,
      kind: referralRewards.kind,
      amountPaise: referralRewards.amountPaise,
      note: referralRewards.note,
      status: referralRewards.status,
      createdAt: referralRewards.createdAt,
      paidAt: referralRewards.paidAt,
      paidRef: referralRewards.paidRef,
      cancelReason: referralRewards.cancelReason,
      referrer: contacts.name,
      code: referrers.code,
      friend: sql<string>`(SELECT c.name FROM leads l JOIN contacts c ON c.id = l.contact_id WHERE l.id = "referrals"."lead_id")`,
      unit: units.unitNumber,
      project: projects.name,
      bookedOn: bookings.bookedOn,
    })
    .from(referralRewards)
    .innerJoin(referrals, eq(referrals.id, referralRewards.referralId))
    .innerJoin(referrers, eq(referrers.id, referralRewards.referrerId))
    .innerJoin(contacts, eq(contacts.id, referrers.contactId))
    .innerJoin(bookings, eq(bookings.id, referralRewards.bookingId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(projects, eq(projects.id, bookings.projectId))
    .where(status ? eq(referralRewards.status, status) : undefined)
    .orderBy(
      sql`CASE ${referralRewards.status} WHEN 'earned' THEN 0 WHEN 'paid' THEN 1 ELSE 2 END`,
      desc(referralRewards.createdAt),
    )
    .limit(200);
  const owed = rows.filter((r) => r.status === "earned").reduce((s, r) => s + r.amountPaise, 0n);
  return {
    rewards: rows.map((r) => ({ ...r, amountPaise: r.amountPaise.toString() })),
    owedPaise: owed.toString(),
    owedCount: rows.filter((r) => r.status === "earned").length,
  };
}

/** Referrers and referred friends in the caller's lead scope, with how far each friend got. */
export async function referralsOverview(tx: Tx, ctx: Ctx) {
  const friendStage = sql<string>`(SELECT ps.category FROM pipeline_stages ps WHERE ps.id = "leads"."stage_id")`;
  const friends = await tx
    .select({
      leadId: referrals.leadId,
      referrerId: referrals.referrerId,
      via: referrals.via,
      createdAt: referrals.createdAt,
      name: contacts.name,
      category: friendStage,
      booked: sql<boolean>`EXISTS (SELECT 1 FROM bookings b WHERE b.lead_id = "leads"."id" AND b.stage NOT IN ('tentative', 'cancelled'))`,
    })
    .from(referrals)
    .innerJoin(leads, eq(leads.id, referrals.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(leadVisible(ctx))
    .orderBy(desc(referrals.createdAt))
    .limit(300);
  const people = await tx
    .select({
      id: referrers.id,
      leadId: referrers.leadId,
      code: referrers.code,
      revokedAt: referrers.revokedAt,
      createdAt: referrers.createdAt,
      name: contacts.name,
      ownerName: users.name,
    })
    .from(referrers)
    .innerJoin(leads, eq(leads.id, referrers.leadId))
    .innerJoin(contacts, eq(contacts.id, referrers.contactId))
    .leftJoin(users, eq(users.id, leads.ownerId))
    .where(and(leadVisible(ctx), isNull(contacts.anonymizedAt)))
    .orderBy(desc(referrers.createdAt))
    .limit(300);
  const rewardRows = await tx
    .select({
      referrerId: referralRewards.referrerId,
      status: referralRewards.status,
      amountPaise: referralRewards.amountPaise,
    })
    .from(referralRewards)
    .where(
      people.length
        ? inArray(
            referralRewards.referrerId,
            people.map((p) => p.id),
          )
        : sql`false`,
    );
  const referrerName = new Map(people.map((p) => [p.id, p.name]));
  const list = people
    .map((p) => {
      const mine = friends.filter((f) => f.referrerId === p.id);
      const rw = rewardRows.filter((r) => r.referrerId === p.id);
      const sum = (st: RewardStatus) =>
        rw
          .filter((r) => r.status === st)
          .reduce((s, r) => s + r.amountPaise, 0n)
          .toString();
      return {
        id: p.id,
        leadId: p.leadId,
        name: p.name,
        code: p.code,
        active: !p.revokedAt,
        ownerName: p.ownerName,
        friends: mine.length,
        booked: mine.filter((f) => f.booked).length,
        earnedPaise: sum("earned"),
        paidPaise: sum("paid"),
      };
    })
    .sort((a, b) => b.booked - a.booked || b.friends - a.friends || a.name.localeCompare(b.name));
  return {
    totals: {
      referrers: people.length,
      friends: friends.length,
      booked: friends.filter((f) => f.booked).length,
    },
    referrers: list,
    friends: friends.slice(0, 50).map((f) => ({
      leadId: f.leadId,
      name: f.name,
      via: f.via,
      createdAt: f.createdAt,
      stage: f.booked ? ("booked" as const) : (f.category as "open" | "won" | "lost"),
      referrer: referrerName.get(f.referrerId) ?? null,
    })),
  };
}

/** The lead page's card: this buyer's own code and link, and who referred them. */
export async function leadReferral(tx: Tx, ctx: Ctx, leadId: string, appUrl: string) {
  const lead = await getVisibleLead(tx, ctx, leadId);
  const settings = await referralSettings(tx);
  const [mine] = await tx
    .select()
    .from(referrers)
    .where(eq(referrers.contactId, lead.contactId))
    .limit(1);
  let own: {
    id: string;
    code: string;
    url: string | null;
    friends: number;
    booked: number;
  } | null = null;
  if (mine) {
    const token = await linkOf(tx, ctx.tenantId, mine);
    const [n] = await tx
      .select({
        friends: sql<number>`count(*)::int`,
        // Written out in full: in a one-table select the column would lose its table name.
        booked: sql<number>`count(*) FILTER (WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.lead_id = "referrals"."lead_id" AND b.stage NOT IN ('tentative', 'cancelled')))::int`,
      })
      .from(referrals)
      .where(eq(referrals.referrerId, mine.id));
    own = {
      id: mine.id,
      code: mine.code,
      url: token ? referralUrl(appUrl, token) : null,
      friends: n?.friends ?? 0,
      booked: n?.booked ?? 0,
    };
  }
  const [by] = await tx
    .select({
      via: referrals.via,
      code: referrers.code,
      name: contacts.name,
      referrerLeadId: referrers.leadId,
    })
    .from(referrals)
    .innerJoin(referrers, eq(referrers.id, referrals.referrerId))
    .innerJoin(contacts, eq(contacts.id, referrers.contactId))
    .where(eq(referrals.leadId, lead.id))
    .limit(1);
  let referredBy = null;
  if (by) {
    const [visible] = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.id, by.referrerLeadId), leadVisible(ctx)))
      .limit(1);
    const rewards = await tx
      .select({
        status: referralRewards.status,
        amountPaise: referralRewards.amountPaise,
        kind: referralRewards.kind,
      })
      .from(referralRewards)
      .innerJoin(referrals, eq(referrals.id, referralRewards.referralId))
      .where(eq(referrals.leadId, lead.id));
    referredBy = {
      name: by.name,
      code: by.code,
      via: by.via,
      leadId: visible ? by.referrerLeadId : null,
      rewards: rewards.map((r) => ({ ...r, amountPaise: r.amountPaise.toString() })),
    };
  }
  return {
    enabled: settings.enabled,
    reward: {
      kind: settings.kind,
      amountPaise: settings.amountPaise.toString(),
      note: settings.note,
    },
    own,
    referredBy,
    can: { act: can(ctx, "lead.update") },
  };
}
