import "server-only";
import { buyerPossession, type BuyerPossession } from "./possession";
import { buyerConstruction, buyerMaySeePhoto, type BuyerConstruction } from "./construction";
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { RequestMeta } from "@/server/context";
import { blindIndex, decryptField, decryptOptional, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  attachments,
  bookingPayments,
  bookings,
  buyerPortalCodes,
  buyerPortalLinks,
  buyerPortalSessions,
  contacts,
  leads,
  projects,
  tenantSettings,
  tenants,
  towers,
  units,
  users,
  constructionStages,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { PolicySubject } from "@/server/policy";
import {
  BUYER_CHECKS,
  CODE_MINUTES,
  CODE_WINDOW_MINUTES,
  LOCK_MINUTES,
  MAX_CODES_PER_WINDOW,
  MAX_FAILED_CHECKS,
  SESSION_HOURS,
  maskEmailForBuyer,
  type BuyerCheck,
} from "@/lib/buyer-portal";
import { istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { getVisibleBooking } from "./bookings";
import { papersForBuyer, type BuyerPaper } from "./booking-papers";
import { filesFor } from "./files";
import { F } from "./leads";
import { shareTokenTenant } from "./matching";

type Subject = PolicySubject & { tenantId: string; userId: string };

/**
 * M20 buyer portal. A buyer opens `/b/<tenantId>.<secret>`; the firm comes only from that token,
 * trusted after its blind index is found inside the firm under RLS. Before anything about the
 * booking is shown the buyer passes the firm's check (last 4 mobile digits, or an emailed code) and
 * gets a session cookie for this link. No commission, notes or staff-only data ever reach the page.
 */

export const BUYER_TOKEN = { table: "buyer_portal_links", column: "token" } as const;

const MIN_MS = 60_000;
const linkHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `buyer:${token}`);
const codeHash = (tenantId: string, linkId: string, code: string) =>
  blindIndex(tenantId, "identifier", `buyer-code:${linkId}:${code}`);
const sessionHash = (tenantId: string, sessionId: string, secret: string) =>
  blindIndex(tenantId, "identifier", `buyer-session:${sessionId}:${secret}`);

export const buyerUrl = (appUrl: string, token: string) =>
  new URL(`/b/${token}`, appUrl).toString();

// ---- Firm setting ---------------------------------------------------------------------------------

export async function buyerCheckMethod(tx: Tx): Promise<BuyerCheck> {
  const [s] = await tx
    .select({ check: tenantSettings.buyerPortalCheck })
    .from(tenantSettings)
    .limit(1);
  const v = s?.check;
  return (BUYER_CHECKS as readonly string[]).includes(v ?? "") ? (v as BuyerCheck) : "phone_digits";
}

export const buyerSettingsInput = z.object({ check: z.enum(BUYER_CHECKS) });

export async function saveBuyerSettings(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  input: z.output<typeof buyerSettingsInput>,
) {
  const before = await buyerCheckMethod(tx);
  await tx
    .insert(tenantSettings)
    .values({ tenantId, buyerPortalCheck: input.check })
    .onConflictDoUpdate({
      target: tenantSettings.tenantId,
      set: { buyerPortalCheck: input.check, updatedAt: new Date() },
    });
  if (before !== input.check)
    await record(tx, actor, {
      action: "settings.update",
      entityType: "tenant_settings",
      entityId: tenantId,
      before: { buyerPortalCheck: before },
      after: { buyerPortalCheck: input.check },
    });
  return { check: input.check };
}

// ---- Staff: the link on a booking -----------------------------------------------------------------

async function liveLinkOf(tx: Tx, bookingId: string) {
  const [l] = await tx
    .select()
    .from(buyerPortalLinks)
    .where(and(eq(buyerPortalLinks.bookingId, bookingId), isNull(buyerPortalLinks.revokedAt)))
    .limit(1);
  return l ?? null;
}

export type BuyerLinkCard = {
  bookingId: string;
  available: boolean;
  check: BuyerCheck;
  link: {
    id: string;
    url: string;
    createdAt: Date;
    lastOpenedAt: Date | null;
    signInCount: number;
    locked: boolean;
  } | null;
};

/** What the booking page shows staff: the live link (to copy) and how it has been used. */
export async function buyerLinkCard(
  tx: Tx,
  ctx: Subject,
  bookingId: string,
  appUrl: string,
  now = new Date(),
): Promise<BuyerLinkCard> {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  const l = await liveLinkOf(tx, b.id);
  return {
    bookingId: b.id,
    available: b.stage !== "cancelled",
    check: await buyerCheckMethod(tx),
    link: l
      ? {
          id: l.id,
          url: buyerUrl(appUrl, await decryptField(tx, ctx.tenantId, BUYER_TOKEN, l.tokenEnc)),
          createdAt: l.createdAt,
          lastOpenedAt: l.lastOpenedAt,
          signInCount: l.signInCount,
          locked: !!l.lockedUntil && l.lockedUntil > now,
        }
      : null,
  };
}

export async function createBuyerLink(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  bookingId: string,
  appUrl: string,
  now = new Date(),
) {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  if (b.stage === "cancelled") throw new ValidationError("This booking is cancelled.");
  const existing = await liveLinkOf(tx, b.id);
  if (existing)
    return {
      id: existing.id,
      url: buyerUrl(appUrl, await decryptField(tx, ctx.tenantId, BUYER_TOKEN, existing.tokenEnc)),
    };
  const token = `${ctx.tenantId}.${randomBytes(24).toString("base64url")}`;
  const id = uuidv7();
  await tx.insert(buyerPortalLinks).values({
    id,
    tenantId: ctx.tenantId,
    bookingId: b.id,
    tokenHash: linkHash(ctx.tenantId, token),
    tokenEnc: await encryptField(tx, ctx.tenantId, BUYER_TOKEN, token),
    createdBy: ctx.userId,
    createdAt: now,
  });
  // The token never goes into the audit log.
  await record(tx, actor, {
    action: "buyer_portal.link.create",
    entityType: "booking",
    entityId: b.id,
    after: { linkId: id },
  });
  return { id, url: buyerUrl(appUrl, token) };
}

/** Switch the live link off: the buyer is signed out everywhere and the old link stops working. */
export async function revokeBuyerLink(tx: Tx, ctx: Subject, actor: AuditActor, bookingId: string) {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  const n = await revokeLinksForBooking(tx, actor, b.id, ctx.userId);
  return { revoked: n };
}

/** Used by staff revoke and by booking cancellation. Returns how many links were switched off. */
export async function revokeLinksForBooking(
  tx: Tx,
  actor: AuditActor,
  bookingId: string,
  by: string | null,
) {
  const now = new Date();
  const live = await tx
    .select({ id: buyerPortalLinks.id, createdBy: buyerPortalLinks.createdBy })
    .from(buyerPortalLinks)
    .where(and(eq(buyerPortalLinks.bookingId, bookingId), isNull(buyerPortalLinks.revokedAt)));
  for (const l of live) {
    await tx
      .update(buyerPortalLinks)
      .set({ revokedAt: now, revokedBy: by ?? l.createdBy, updatedAt: now })
      .where(eq(buyerPortalLinks.id, l.id));
    await tx
      .update(buyerPortalSessions)
      .set({ revokedAt: now })
      .where(and(eq(buyerPortalSessions.linkId, l.id), isNull(buyerPortalSessions.revokedAt)));
    await record(tx, actor, {
      action: "buyer_portal.link.revoke",
      entityType: "booking",
      entityId: bookingId,
      before: { linkId: l.id, live: true },
      after: { live: false },
    });
  }
  return live.length;
}

// ---- Staff: documents shared with the buyer -------------------------------------------------------

export const shareWithBuyerInput = z.object({ attachmentId: z.uuid(), shared: z.boolean() });

/** A lead document (not a custom-field file) the buyer may see on their page. Returns the lead. */
export async function setSharedWithBuyer(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof shareWithBuyerInput>,
  visibleLead: (leadId: string) => Promise<{ id: string }>,
) {
  const [a] = await tx
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.id, input.attachmentId),
        eq(attachments.entityType, "lead"),
        isNull(attachments.fieldKey),
        isNull(attachments.deletedAt),
      ),
    )
    .limit(1);
  if (!a) throw new NotFoundError();
  const lead = await visibleLead(a.entityId);
  if (a.sharedWithBuyer === input.shared) return { id: a.id, leadId: lead.id };
  await tx
    .update(attachments)
    .set({ sharedWithBuyer: input.shared })
    .where(eq(attachments.id, a.id));
  await record(tx, actor, {
    action: input.shared ? "attachment.buyer_share" : "attachment.buyer_unshare",
    entityType: "lead",
    entityId: lead.id,
    before: { attachmentId: a.id, sharedWithBuyer: a.sharedWithBuyer },
    after: { sharedWithBuyer: input.shared },
  });
  return { id: a.id, leadId: lead.id };
}

// ---- Public: link, checks and sessions ------------------------------------------------------------

type LinkRow = typeof buyerPortalLinks.$inferSelect;
export type Meta =
  RequestMeta | { ip: string | null; userAgent: string | null; requestId: string | null };

export const systemActor = (tenantId: string, meta: Meta): AuditActor => ({
  tenantId,
  userId: null,
  kind: "system",
  ip: meta.ip,
  userAgent: meta.userAgent,
  requestId: meta.requestId,
});

/** The live link for a token, with its booking still standing; null for anything else. */
export async function liveLink(tx: Tx, tenantId: string, token: string) {
  const [l] = await tx
    .select({ link: buyerPortalLinks, stage: bookings.stage, leadId: bookings.leadId })
    .from(buyerPortalLinks)
    .innerJoin(bookings, eq(bookings.id, buyerPortalLinks.bookingId))
    .where(
      and(
        eq(buyerPortalLinks.tokenHash, linkHash(tenantId, token)),
        isNull(buyerPortalLinks.revokedAt),
      ),
    )
    .limit(1);
  if (!l || l.stage === "cancelled") return null;
  return l;
}

export async function buyerContact(tx: Tx, leadId: string) {
  const [c] = await tx
    .select({
      name: contacts.name,
      phoneEnc: contacts.phoneEnc,
      altPhoneEnc: contacts.altPhoneEnc,
      emailEnc: contacts.emailEnc,
      anonymizedAt: contacts.anonymizedAt,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(leads.id, leadId))
    .limit(1);
  return c && !c.anonymizedAt ? c : null;
}

export const isLocked = (l: LinkRow, now: Date) => !!l.lockedUntil && l.lockedUntil > now;

/** A wrong answer: count it, and lock the link for a while after too many. */
export async function failCheck(tx: Tx, tenantId: string, l: LinkRow, meta: Meta, now: Date) {
  const [u] = await tx
    .update(buyerPortalLinks)
    .set({ failedChecks: sql`${buyerPortalLinks.failedChecks} + 1`, updatedAt: now })
    .where(eq(buyerPortalLinks.id, l.id))
    .returning({ failed: buyerPortalLinks.failedChecks });
  const failed = u?.failed ?? MAX_FAILED_CHECKS;
  if (failed < MAX_FAILED_CHECKS) return { ok: false as const, reason: "wrong" as const };
  await tx
    .update(buyerPortalLinks)
    .set({ failedChecks: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * MIN_MS) })
    .where(eq(buyerPortalLinks.id, l.id));
  await record(tx, systemActor(tenantId, meta), {
    action: "buyer_portal.lock",
    entityType: "booking",
    entityId: l.bookingId,
    after: { linkId: l.id, minutes: LOCK_MINUTES },
  });
  return { ok: false as const, reason: "locked" as const };
}

/** A right answer: reset the counter and start a session. Returns the cookie value. */
async function passCheck(
  tx: Tx,
  tenantId: string,
  l: LinkRow,
  method: BuyerCheck,
  meta: Meta,
  now: Date,
) {
  await tx
    .update(buyerPortalLinks)
    .set({
      failedChecks: 0,
      lockedUntil: null,
      signInCount: sql`${buyerPortalLinks.signInCount} + 1`,
      lastOpenedAt: now,
      updatedAt: now,
    })
    .where(eq(buyerPortalLinks.id, l.id));
  const id = uuidv7();
  const secret = randomBytes(32).toString("base64url");
  await tx.insert(buyerPortalSessions).values({
    id,
    tenantId,
    linkId: l.id,
    secretHash: sessionHash(tenantId, id, secret),
    expiresAt: new Date(now.getTime() + SESSION_HOURS * 60 * MIN_MS),
    createdAt: now,
  });
  await record(tx, systemActor(tenantId, meta), {
    action: "buyer_portal.login",
    entityType: "booking",
    entityId: l.bookingId,
    after: { linkId: l.id, method },
  });
  return { ok: true as const, session: `${id}.${secret}` };
}

export type CheckResult =
  | { ok: true; session: string }
  | { ok: false; reason: "gone" | "wrong" | "locked" | "method" | "no_phone" | "expired" };

const sameDigits = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The buyer typed the last 4 digits of their mobile (or alternate mobile). */
export async function verifyBuyerDigits(
  token: string,
  digits: string,
  meta: Meta,
  now = new Date(),
): Promise<CheckResult> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return { ok: false, reason: "gone" };
  return withTenant({ tenantId }, async (tx) => {
    const found = await liveLink(tx, tenantId, token);
    if (!found) return { ok: false, reason: "gone" };
    const l = found.link;
    if (isLocked(l, now)) return { ok: false, reason: "locked" };
    if ((await buyerCheckMethod(tx)) !== "phone_digits") return { ok: false, reason: "method" };
    const c = await buyerContact(tx, found.leadId);
    const phones = c
      ? [
          await decryptOptional(tx, tenantId, F.phone, c.phoneEnc),
          await decryptOptional(tx, tenantId, F.altPhone, c.altPhoneEnc),
        ].filter((p): p is string => !!p)
      : [];
    if (!phones.length) return { ok: false, reason: "no_phone" };
    // Compare every number, so the time taken doesn't say which one matched.
    let match = false;
    for (const p of phones) if (sameDigits(p.replace(/\D/g, "").slice(-4), digits)) match = true;
    return match
      ? passCheck(tx, tenantId, l, "phone_digits", meta, now)
      : failCheck(tx, tenantId, l, meta, now);
  });
}

export type SendCodeResult =
  | { sent: true; hint: string }
  | { sent: false; reason: "gone" | "locked" | "method" | "no_email" | "too_many" };

/**
 * Email a fresh 6-digit code to the buyer's address on file. Only its keyed hash is stored. The
 * mail is sent after the database commit; `deliver` is injectable for tests.
 */
export async function sendBuyerCode(
  token: string,
  meta: Meta,
  deliver: (to: string, code: string, firmName: string) => Promise<void>,
  now = new Date(),
): Promise<SendCodeResult & { code?: string }> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return { sent: false, reason: "gone" };
  const r = await withTenant({ tenantId }, async (tx) => {
    const found = await liveLink(tx, tenantId, token);
    if (!found) return { sent: false as const, reason: "gone" as const };
    const l = found.link;
    if (isLocked(l, now)) return { sent: false as const, reason: "locked" as const };
    if ((await buyerCheckMethod(tx)) !== "email_code")
      return { sent: false as const, reason: "method" as const };
    const c = await buyerContact(tx, found.leadId);
    const email = c ? await decryptOptional(tx, tenantId, F.email, c.emailEnc) : null;
    if (!email) return { sent: false as const, reason: "no_email" as const };
    const [n] = await tx
      .select({ n: count() })
      .from(buyerPortalCodes)
      .where(
        and(
          eq(buyerPortalCodes.linkId, l.id),
          gt(buyerPortalCodes.createdAt, new Date(now.getTime() - CODE_WINDOW_MINUTES * MIN_MS)),
        ),
      );
    if ((n?.n ?? 0) >= MAX_CODES_PER_WINDOW)
      return { sent: false as const, reason: "too_many" as const };
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    // A new code replaces any earlier one.
    await tx
      .update(buyerPortalCodes)
      .set({ usedAt: now })
      .where(and(eq(buyerPortalCodes.linkId, l.id), isNull(buyerPortalCodes.usedAt)));
    await tx.insert(buyerPortalCodes).values({
      id: uuidv7(),
      tenantId,
      linkId: l.id,
      codeHash: codeHash(tenantId, l.id, code),
      expiresAt: new Date(now.getTime() + CODE_MINUTES * MIN_MS),
      createdAt: now,
    });
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    return { sent: true as const, email, code, firmName: firm?.name ?? "" };
  });
  if (!r.sent) return r;
  await deliver(r.email, r.code, r.firmName);
  return { sent: true, hint: maskEmailForBuyer(r.email), code: r.code };
}

/** The buyer typed the emailed code. */
export async function verifyBuyerCode(
  token: string,
  code: string,
  meta: Meta,
  now = new Date(),
): Promise<CheckResult> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return { ok: false, reason: "gone" };
  return withTenant({ tenantId }, async (tx) => {
    const found = await liveLink(tx, tenantId, token);
    if (!found) return { ok: false, reason: "gone" };
    const l = found.link;
    if (isLocked(l, now)) return { ok: false, reason: "locked" };
    if ((await buyerCheckMethod(tx)) !== "email_code") return { ok: false, reason: "method" };
    const [c] = await tx
      .select()
      .from(buyerPortalCodes)
      .where(and(eq(buyerPortalCodes.linkId, l.id), isNull(buyerPortalCodes.usedAt)))
      .orderBy(desc(buyerPortalCodes.createdAt))
      .limit(1);
    if (!c || c.expiresAt <= now) return { ok: false, reason: "expired" };
    const given = Buffer.from(codeHash(tenantId, l.id, code));
    const stored = Buffer.from(c.codeHash);
    if (given.length !== stored.length || !timingSafeEqual(given, stored))
      return failCheck(tx, tenantId, l, meta, now);
    await tx.update(buyerPortalCodes).set({ usedAt: now }).where(eq(buyerPortalCodes.id, c.id));
    return passCheck(tx, tenantId, l, "email_code", meta, now);
  });
}

/** The session a cookie names, if it is for this link and still good. */
export async function liveSession(
  tx: Tx,
  tenantId: string,
  linkId: string,
  session: string | null,
  now: Date,
) {
  if (!session) return null;
  const [id, secret, ...rest] = session.split(".");
  if (rest.length || !id || !secret || !/^[\w-]{30,60}$/.test(secret)) return null;
  if (!z.uuid().safeParse(id).success) return null;
  const [s] = await tx
    .select({ id: buyerPortalSessions.id })
    .from(buyerPortalSessions)
    .where(
      and(
        eq(buyerPortalSessions.id, id),
        eq(buyerPortalSessions.linkId, linkId),
        eq(buyerPortalSessions.secretHash, sessionHash(tenantId, id, secret)),
        isNull(buyerPortalSessions.revokedAt),
        gt(buyerPortalSessions.expiresAt, now),
      ),
    )
    .limit(1);
  return s ?? null;
}

export async function signOutBuyer(token: string, session: string | null, now = new Date()) {
  const tenantId = shareTokenTenant(token);
  if (!tenantId || !session) return { ok: true };
  return withTenant({ tenantId }, async (tx) => {
    const found = await liveLink(tx, tenantId, token);
    if (!found) return { ok: true };
    const s = await liveSession(tx, tenantId, found.link.id, session, now);
    if (s)
      await tx
        .update(buyerPortalSessions)
        .set({ revokedAt: now })
        .where(eq(buyerPortalSessions.id, s.id));
    return { ok: true };
  });
}

// ---- Public: the page ----------------------------------------------------------------------------

export type BuyerPayment = {
  id: string;
  label: string;
  dueOn: string | null;
  /** M45: the construction stage it waits on (or was demanded by). */
  stageName: string | null;
  amountPaise: string;
  receivedPaise: string;
  receivedOn: string | null;
  receipts: { id: string; name: string }[];
};

export type BuyerPortalView = {
  buyerName: string;
  firmName: string;
  agentName: string | null;
  stage: (typeof bookings.$inferSelect)["stage"];
  bookedOn: string;
  agreementOn: string | null;
  possessionOn: string | null;
  agreementValuePaise: string;
  loanBank: string | null;
  loanStatus: (typeof bookings.$inferSelect)["loanStatus"];
  unit: {
    projectName: string | null;
    reraNumber: string | null;
    locality: string | null;
    city: string | null;
    towerName: string | null;
    unitNumber: string | null;
    floor: number | null;
    bhk: number | null;
    carpetSqft: number | null;
    superSqft: number | null;
  };
  payments: BuyerPayment[];
  totals: { duePaise: string; receivedPaise: string; pendingPaise: string; overduePaise: string };
  documents: { id: string; name: string; createdAt: Date }[];
  /** M28: booking papers sent to the buyer, and their answers. */
  papers: BuyerPaper[];
  /** M42: possession date, checklist and snags. */
  possession: BuyerPossession;
  /** M45: construction stages and shared site updates. */
  construction: BuyerConstruction;
};

export type BuyerGate =
  | { state: "gone" }
  | {
      state: "check";
      firmName: string;
      method: BuyerCheck;
      locked: boolean;
      /** For email codes: where the code goes, masked; null when there is no email on file. */
      emailHint: string | null;
      hasPhone: boolean;
    }
  | { state: "open"; view: BuyerPortalView };

/** Open the page: without a good session the buyer sees only the firm's name and the check. */
export async function openBuyerPortal(
  token: string,
  session: string | null,
  now = new Date(),
): Promise<BuyerGate> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return { state: "gone" };
  return withTenant({ tenantId }, async (tx) => {
    const found = await liveLink(tx, tenantId, token);
    if (!found) return { state: "gone" };
    const l = found.link;
    const s = await liveSession(tx, tenantId, l.id, session, now);
    if (!s) {
      const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      const method = await buyerCheckMethod(tx);
      const c = await buyerContact(tx, found.leadId);
      const email =
        method === "email_code" && c
          ? await decryptOptional(tx, tenantId, F.email, c.emailEnc)
          : null;
      return {
        state: "check",
        firmName: firm?.name ?? "",
        method,
        locked: isLocked(l, now),
        emailHint: email ? maskEmailForBuyer(email) : null,
        hasPhone: !!(c?.phoneEnc || c?.altPhoneEnc),
      };
    }
    await tx
      .update(buyerPortalLinks)
      .set({ lastOpenedAt: now })
      .where(eq(buyerPortalLinks.id, l.id));
    return { state: "open", view: await portalView(tx, tenantId, l.bookingId, now) };
  });
}

export async function portalView(
  tx: Tx,
  tenantId: string,
  bookingId: string,
  now: Date,
): Promise<BuyerPortalView> {
  const [b] = await tx
    .select({
      booking: bookings,
      projectName: projects.name,
      reraNumber: projects.reraNumber,
      projectLocality: projects.locality,
      projectCity: projects.city,
      towerName: towers.name,
      unitNumber: units.unitNumber,
      floor: units.floor,
      bhk: units.bhk,
      carpetSqft: units.carpetSqft,
      superSqft: units.superSqft,
      unitLocality: units.locality,
      unitCity: units.city,
      society: units.society,
      agentName: users.name,
      buyerName: contacts.name,
    })
    .from(bookings)
    .innerJoin(leads, eq(leads.id, bookings.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(projects, eq(projects.id, sql`coalesce(${bookings.projectId}, ${units.projectId})`))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .leftJoin(users, eq(users.id, bookings.ownerId))
    .where(eq(bookings.id, bookingId))
    .limit(1);
  if (!b) throw new NotFoundError();
  const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
  const pays = await tx
    .select({ p: bookingPayments, stageName: constructionStages.name })
    .from(bookingPayments)
    .leftJoin(constructionStages, eq(constructionStages.id, bookingPayments.stageId))
    .where(eq(bookingPayments.bookingId, bookingId))
    .orderBy(asc(bookingPayments.position), asc(bookingPayments.createdAt))
    .then((rows) => rows.map((r) => ({ ...r.p, stageName: r.stageName })));
  const receipts = await filesFor(
    tx,
    tenantId,
    "booking_payment",
    pays.map((p) => p.id),
  );
  const shared = await tx
    .select({ id: attachments.id })
    .from(attachments)
    .where(
      and(
        eq(attachments.entityType, "lead"),
        eq(attachments.entityId, b.booking.leadId),
        eq(attachments.sharedWithBuyer, true),
        isNull(attachments.deletedAt),
        isNull(attachments.fieldKey),
      ),
    );
  const sharedIds = new Set(shared.map((s) => s.id));
  const docs = sharedIds.size
    ? (await filesFor(tx, tenantId, "lead", [b.booking.leadId])).filter((f) => sharedIds.has(f.id))
    : [];
  const today = istDateKey(now);
  let due = 0n;
  let received = 0n;
  let overdue = 0n;
  for (const p of pays) {
    due += p.amountPaise;
    received += p.receivedPaise;
    const left = p.amountPaise - p.receivedPaise;
    if (left > 0n && p.dueOn && p.dueOn < today) overdue += left;
  }
  const pending = due > received ? due - received : 0n;
  return {
    buyerName: b.buyerName,
    firmName: firm?.name ?? "",
    agentName: b.agentName,
    stage: b.booking.stage,
    bookedOn: b.booking.bookedOn,
    agreementOn: b.booking.agreementOn,
    possessionOn: b.booking.possessionOn,
    agreementValuePaise: b.booking.agreementValuePaise.toString(),
    loanBank: b.booking.loanBank,
    loanStatus: b.booking.loanStatus,
    unit: {
      projectName: b.projectName ?? b.society,
      reraNumber: b.reraNumber,
      locality: b.projectLocality ?? b.unitLocality,
      city: b.projectCity ?? b.unitCity,
      towerName: b.towerName,
      unitNumber: b.unitNumber,
      floor: b.floor,
      bhk: b.bhk,
      carpetSqft: b.carpetSqft,
      superSqft: b.superSqft,
    },
    payments: pays.map((p) => ({
      id: p.id,
      label: p.label,
      dueOn: p.dueOn,
      stageName: p.stageName,
      amountPaise: p.amountPaise.toString(),
      receivedPaise: p.receivedPaise.toString(),
      receivedOn: p.receivedOn,
      receipts: receipts
        .filter((r) => r.entityId === p.id)
        .map((r) => ({ id: r.id, name: r.name })),
    })),
    totals: {
      duePaise: due.toString(),
      receivedPaise: received.toString(),
      pendingPaise: pending.toString(),
      overduePaise: overdue.toString(),
    },
    documents: docs.map((d) => ({ id: d.id, name: d.name, createdAt: d.createdAt })),
    papers: await papersForBuyer(tx, bookingId),
    possession: await buyerPossession(tx, b.booking, now),
    construction: await buyerConstruction(tx, tenantId, b.booking),
  };
}

/**
 * A file on the buyer's page: a receipt of one of this booking's payments, or a lead document
 * shared with the buyer. Needs a good session. Audited.
 */
export async function buyerFile(
  token: string,
  session: string | null,
  attachmentId: string,
  meta: Meta,
  now = new Date(),
) {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const found = await liveLink(tx, tenantId, token);
    if (!found) return null;
    const s = await liveSession(tx, tenantId, found.link.id, session, now);
    if (!s) return null;
    const payIds = (
      await tx
        .select({ id: bookingPayments.id })
        .from(bookingPayments)
        .where(eq(bookingPayments.bookingId, found.link.bookingId))
    ).map((p) => p.id);
    const [a] = await tx
      .select()
      .from(attachments)
      .where(
        and(
          eq(attachments.id, attachmentId),
          isNull(attachments.deletedAt),
          isNull(attachments.fieldKey),
          or(
            payIds.length
              ? and(
                  eq(attachments.entityType, "booking_payment"),
                  inArray(attachments.entityId, payIds),
                )
              : sql`false`,
            and(
              eq(attachments.entityType, "lead"),
              eq(attachments.entityId, found.leadId),
              eq(attachments.sharedWithBuyer, true),
            ),
          ),
        ),
      )
      .limit(1);
    const photo =
      a ??
      (await (async () => {
        const [c] = await tx
          .select()
          .from(attachments)
          .where(
            and(
              eq(attachments.id, attachmentId),
              eq(attachments.entityType, "construction_update"),
              isNull(attachments.deletedAt),
            ),
          )
          .limit(1);
        if (!c) return null;
        const [bk] = await tx.select().from(bookings).where(eq(bookings.id, found.link.bookingId));
        return bk && (await buyerMaySeePhoto(tx, bk, c.entityId)) ? c : null;
      })());
    if (!photo) return null;
    await record(tx, systemActor(tenantId, meta), {
      action: "buyer_portal.file.view",
      entityType: "booking",
      entityId: found.link.bookingId,
      after: { attachmentId: photo.id, linkId: found.link.id },
    });
    return { tenantId, attachment: photo };
  });
}

// ---- Retention -----------------------------------------------------------------------------------

/** Used codes and ended sessions after a day; links switched off more than a year ago. */
export async function pruneBuyerPortal(tx: Tx, now = new Date()) {
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const yearAgo = new Date(now.getTime() - 365 * 86_400_000);
  const codes = await tx
    .delete(buyerPortalCodes)
    .where(lt(buyerPortalCodes.expiresAt, dayAgo))
    .returning({ id: buyerPortalCodes.id });
  const sessions = await tx
    .delete(buyerPortalSessions)
    .where(or(lt(buyerPortalSessions.expiresAt, dayAgo), lt(buyerPortalSessions.revokedAt, dayAgo)))
    .returning({ id: buyerPortalSessions.id });
  const links = await tx
    .delete(buyerPortalLinks)
    .where(lt(buyerPortalLinks.revokedAt, yearAgo))
    .returning({ id: buyerPortalLinks.id });
  return { codes: codes.length, sessions: sessions.length, links: links.length };
}

// ---- M21: payment statement --------------------------------------------------------------------

export async function firmForPdf(tx: Tx) {
  const [firm] = await tx
    .select({
      name: tenants.name,
      legalName: tenantSettings.legalName,
      address: tenantSettings.address,
      city: tenantSettings.city,
    })
    .from(tenants)
    .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
    .limit(1);
  return firm ?? { name: "", legalName: null, address: null, city: null };
}

/** Staff: the statement of a booking they can see. */
export async function statementForStaff(tx: Tx, ctx: Subject, bookingId: string, now = new Date()) {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  return { view: await portalView(tx, ctx.tenantId, b.id, now), firm: await firmForPdf(tx) };
}

/** The buyer: the statement of their own booking, with a session for this link. Audited. */
export async function statementForBuyer(
  token: string,
  session: string | null,
  meta: Meta,
  now = new Date(),
) {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const found = await liveLink(tx, tenantId, token);
    if (!found) return null;
    if (!(await liveSession(tx, tenantId, found.link.id, session, now))) return null;
    await record(tx, systemActor(tenantId, meta), {
      action: "buyer_portal.statement",
      entityType: "booking",
      entityId: found.link.bookingId,
      after: { linkId: found.link.id },
    });
    return {
      view: await portalView(tx, tenantId, found.link.bookingId, now),
      firm: await firmForPdf(tx),
    };
  });
}
