import "server-only";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptField, decryptOptional } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  bookingPapers,
  bookingPayments,
  bookings,
  buyerPortalLinks,
  contacts,
  developers,
  leads,
  paperTemplates,
  projects,
  tenants,
  towers,
  units,
  users,
} from "@/server/db/schema";
import { ConflictError, NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import {
  ACCEPT_CODE_MINUTES,
  ACCEPT_CODE_WINDOW_MINUTES,
  DEFAULT_BODIES,
  MAX_ACCEPT_CODES,
  PAPER_KINDS,
  paperNumber,
  type PaperKind,
  type PaperSnapshot,
  type PaperStatus,
  type PaperValues,
  type paperTemplateInput,
} from "@/lib/booking-papers";
import { maskEmailForBuyer } from "@/lib/buyer-portal";
import {
  financialYear,
  formatArea,
  formatDate,
  formatINRFull,
  formatINRWords,
  istDateKey,
} from "@/lib/format";
import { maskPhone } from "@/lib/phone";
import { uuidv7 } from "@/lib/uuid";
import { getVisibleBooking } from "./bookings";
import {
  buyerContact,
  buyerUrl,
  BUYER_TOKEN,
  failCheck,
  firmForPdf,
  isLocked,
  liveLink,
  liveSession,
  systemActor,
  type Meta,
} from "./buyer-portal";
import { F } from "./leads";
import { shareTokenTenant } from "./matching";
import { notify } from "./notifications";

type Subject = PolicySubject & { tenantId: string; userId: string };
const MIN_MS = 60_000;

/**
 * M28 booking papers. Staff with `booking.manage` make a booking form or an allotment letter from a
 * booking they can see; it is a snapshot (values, wording and schedule as they were). Sending puts
 * it on the buyer's page (the M20 portal, so the buyer has already proved who they are) and fixes
 * its content hash. The buyer accepts with a fresh one-time code sent to their mobile (or email),
 * or declines with a reason. Wrong codes count towards the portal link's lock.
 */

const codeHash = (tenantId: string, paperId: string, code: string) =>
  blindIndex(tenantId, "identifier", `paper-code:${paperId}:${code}`);

/** sha256 of the paper's number, kind and snapshot: acceptance is for exactly this content. */
export function paperHash(p: { number: string; kind: PaperKind; snapshot: PaperSnapshot }) {
  return createHash("sha256")
    .update(JSON.stringify({ number: p.number, kind: p.kind, snapshot: p.snapshot }))
    .digest("hex");
}

// ---- Templates ------------------------------------------------------------------------------------

export type PaperTemplateRow = {
  kind: PaperKind;
  body: string;
  version: number;
  custom: boolean;
  defaultBody: string;
  updatedAt: Date | null;
};

export async function listPaperTemplates(tx: Tx): Promise<PaperTemplateRow[]> {
  const rows = await tx.select().from(paperTemplates);
  return PAPER_KINDS.map((kind) => {
    const r = rows.find((x) => x.kind === kind);
    return {
      kind,
      body: r?.body ?? DEFAULT_BODIES[kind],
      version: r?.version ?? 0,
      custom: !!r,
      defaultBody: DEFAULT_BODIES[kind],
      updatedAt: r?.updatedAt ?? null,
    };
  });
}

export async function savePaperTemplate(
  tx: Tx,
  ctx: { tenantId: string; userId: string },
  actor: AuditActor,
  input: z.output<typeof paperTemplateInput>,
) {
  const [before] = await tx
    .select()
    .from(paperTemplates)
    .where(eq(paperTemplates.kind, input.kind))
    .limit(1);
  if (before?.body === input.body) return { kind: input.kind, version: before.version };
  const [r] = await tx
    .insert(paperTemplates)
    .values({ tenantId: ctx.tenantId, kind: input.kind, body: input.body, updatedBy: ctx.userId })
    .onConflictDoUpdate({
      target: [paperTemplates.tenantId, paperTemplates.kind],
      set: {
        body: input.body,
        version: sql`${paperTemplates.version} + 1`,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      },
    })
    .returning({ version: paperTemplates.version });
  await record(tx, actor, {
    action: "paper_template.update",
    entityType: "paper_template",
    entityId: ctx.tenantId,
    before: before ? { kind: input.kind, version: before.version, chars: before.body.length } : {},
    after: { kind: input.kind, version: r!.version, chars: input.body.length },
  });
  return { kind: input.kind, version: r!.version };
}

/** Back to the built-in wording. */
export async function resetPaperTemplate(
  tx: Tx,
  ctx: { tenantId: string },
  actor: AuditActor,
  kind: PaperKind,
) {
  const [gone] = await tx
    .delete(paperTemplates)
    .where(eq(paperTemplates.kind, kind))
    .returning({ version: paperTemplates.version });
  if (gone)
    await record(tx, actor, {
      action: "paper_template.reset",
      entityType: "paper_template",
      entityId: ctx.tenantId,
      before: { kind, version: gone.version },
    });
  return { kind };
}

// ---- Making papers --------------------------------------------------------------------------------

/** Everything a paper prints about a booking. */
async function bookingFacts(tx: Tx, bookingId: string) {
  const [b] = await tx
    .select({
      booking: bookings,
      buyerName: contacts.name,
      projectName: projects.name,
      reraNumber: projects.reraNumber,
      society: units.society,
      developerName: developers.name,
      towerName: towers.name,
      unitNumber: units.unitNumber,
      floor: units.floor,
      bhk: units.bhk,
      carpetSqft: units.carpetSqft,
      superSqft: units.superSqft,
      agentName: users.name,
    })
    .from(bookings)
    .innerJoin(leads, eq(leads.id, bookings.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(projects, eq(projects.id, sql`coalesce(${bookings.projectId}, ${units.projectId})`))
    .leftJoin(
      developers,
      eq(developers.id, sql`coalesce(${bookings.developerId}, ${projects.developerId})`),
    )
    .leftJoin(towers, eq(towers.id, units.towerId))
    .leftJoin(users, eq(users.id, bookings.ownerId))
    .where(eq(bookings.id, bookingId))
    .limit(1);
  if (!b) throw new NotFoundError();
  return b;
}

const orEmpty = (v: string | number | null | undefined) =>
  v === null || v === undefined ? "" : String(v);

export const paperTitle = (kind: PaperKind) =>
  kind === "booking_form" ? "Booking form" : "Allotment letter";

export async function createPaper(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: { bookingId: string; kind: PaperKind },
  now = new Date(),
) {
  const visible = await getVisibleBooking(tx, ctx, input.bookingId);
  if (visible.stage === "cancelled")
    throw new ConflictError("This booking is cancelled, so it can't have new papers.");
  const [live] = await tx
    .select({ number: bookingPapers.number })
    .from(bookingPapers)
    .where(
      and(
        eq(bookingPapers.bookingId, visible.id),
        eq(bookingPapers.kind, input.kind),
        inArray(bookingPapers.status, ["draft", "sent", "accepted"]),
      ),
    )
    .limit(1);
  if (live)
    throw new ConflictError(
      `${live.number} is still live. Withdraw it first to make a new ${paperTitle(input.kind).toLowerCase()}.`,
    );
  const f = await bookingFacts(tx, visible.id);
  const [tpl] = await tx
    .select()
    .from(paperTemplates)
    .where(eq(paperTemplates.kind, input.kind))
    .limit(1);
  const pays = await tx
    .select({
      label: bookingPayments.label,
      dueOn: bookingPayments.dueOn,
      amountPaise: bookingPayments.amountPaise,
    })
    .from(bookingPayments)
    .where(eq(bookingPayments.bookingId, visible.id))
    .orderBy(asc(bookingPayments.position), asc(bookingPayments.createdAt));
  const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);

  const today = istDateKey(now);
  const fy = financialYear(today);
  // One number at a time per firm, so two people never get the same paper number.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`papers:${ctx.tenantId}`}))`);
  const prefix = paperNumber(input.kind, fy, 0).replace(/0+$/, "");
  const [{ n }] = (await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(bookingPapers)
    .where(sql`${bookingPapers.number} like ${`${prefix}%`}`)) as [{ n: number }];
  const number = paperNumber(input.kind, fy, n + 1);

  const b = f.booking;
  const values: PaperValues = {
    "buyer.name": f.buyerName,
    "firm.name": firm?.name ?? "",
    "project.name": orEmpty(f.projectName ?? f.society),
    "project.rera": orEmpty(f.reraNumber),
    "developer.name": orEmpty(f.developerName),
    "unit.tower": orEmpty(f.towerName),
    "unit.number": orEmpty(f.unitNumber),
    "unit.floor": orEmpty(f.floor),
    "unit.bhk": f.bhk ? `${f.bhk} BHK` : "",
    "unit.carpet": f.carpetSqft ? formatArea(f.carpetSqft) : "",
    "unit.super": f.superSqft ? formatArea(f.superSqft) : "",
    "booking.date": formatDate(b.bookedOn),
    "booking.value": formatINRFull(b.agreementValuePaise),
    "booking.value_words": formatINRWords(b.agreementValuePaise),
    "booking.agreement_date": b.agreementOn ? formatDate(b.agreementOn) : "",
    "booking.possession_date": b.possessionOn ? formatDate(b.possessionOn) : "",
    "agent.name": orEmpty(f.agentName),
    "paper.number": number,
    "paper.date": formatDate(today),
  };
  const snapshot: PaperSnapshot = {
    values,
    body: tpl?.body ?? DEFAULT_BODIES[input.kind],
    payments: pays.map((p) => ({
      label: p.label,
      dueOn: p.dueOn,
      amountPaise: p.amountPaise.toString(),
    })),
  };
  const id = uuidv7();
  await tx.insert(bookingPapers).values({
    id,
    tenantId: ctx.tenantId,
    bookingId: visible.id,
    leadId: visible.leadId,
    kind: input.kind,
    number,
    templateVersion: tpl?.version ?? 0,
    snapshot,
    createdBy: ctx.userId,
    createdAt: now,
    updatedAt: now,
  });
  await record(tx, actor, {
    action: "booking_paper.create",
    entityType: "booking",
    entityId: visible.id,
    after: {
      paperId: id,
      kind: input.kind,
      number,
      templateVersion: tpl?.version ?? 0,
      agreementPaise: b.agreementValuePaise.toString(),
    },
  });
  return { id, number };
}

/** A paper on a booking the caller can see. */
async function visiblePaper(tx: Tx, ctx: Subject, paperId: string) {
  const [p] = await tx.select().from(bookingPapers).where(eq(bookingPapers.id, paperId)).limit(1);
  if (!p) throw new NotFoundError();
  await getVisibleBooking(tx, ctx, p.bookingId);
  return p;
}

async function liveLinkFor(tx: Tx, bookingId: string) {
  const [l] = await tx
    .select({ id: buyerPortalLinks.id, tokenEnc: buyerPortalLinks.tokenEnc })
    .from(buyerPortalLinks)
    .where(and(eq(buyerPortalLinks.bookingId, bookingId), isNull(buyerPortalLinks.revokedAt)))
    .orderBy(desc(buyerPortalLinks.createdAt))
    .limit(1);
  return l ?? null;
}

/**
 * Put a draft on the buyer's page. Needs a live buyer link. Returns the link and, when the buyer
 * has an email on file, the mail to send after the commit (no PII in the text but their name).
 */
export async function sendPaper(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  paperId: string,
  appUrl: string,
  now = new Date(),
) {
  const p = await visiblePaper(tx, ctx, paperId);
  if (p.status !== "draft") throw new ConflictError("Only a draft can be sent.");
  const link = await liveLinkFor(tx, p.bookingId);
  if (!link) throw new ValidationError("Make a buyer link on this booking first.");
  const hash = paperHash(p);
  await tx
    .update(bookingPapers)
    .set({ status: "sent", sentAt: now, sentBy: ctx.userId, contentHash: hash, updatedAt: now })
    .where(eq(bookingPapers.id, p.id));
  await record(tx, actor, {
    action: "booking_paper.send",
    entityType: "booking",
    entityId: p.bookingId,
    after: { paperId: p.id, number: p.number, contentHash: hash },
  });
  const token = await decryptField(tx, ctx.tenantId, BUYER_TOKEN, link.tokenEnc);
  const url = buyerUrl(appUrl, token);
  const c = await buyerContact(tx, p.leadId);
  const email = c ? await decryptOptional(tx, ctx.tenantId, F.email, c.emailEnc) : null;
  const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
  return {
    id: p.id,
    url,
    mail: email
      ? {
          to: email,
          subject: `${paperTitle(p.kind)} ${p.number} from ${firm?.name ?? "your broker"}`,
          text: `Dear ${p.snapshot.values["buyer.name"]},\n\nYour ${paperTitle(p.kind).toLowerCase()} ${p.number} is ready. Please read it and accept it, or tell us what to change, on your booking page:\n\n${url}\n\nYou will be asked to confirm it is you first.\n\n${firm?.name ?? ""}`,
        }
      : null,
  };
}

export async function withdrawPaper(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  paperId: string,
  now = new Date(),
) {
  const p = await visiblePaper(tx, ctx, paperId);
  if (p.status === "withdrawn" || p.status === "declined")
    throw new ConflictError("This paper is already closed.");
  await tx
    .update(bookingPapers)
    .set({
      status: "withdrawn",
      withdrawnAt: now,
      withdrawnBy: ctx.userId,
      codeHash: null,
      codeExpiresAt: null,
      updatedAt: now,
    })
    .where(eq(bookingPapers.id, p.id));
  await record(tx, actor, {
    action: "booking_paper.withdraw",
    entityType: "booking",
    entityId: p.bookingId,
    before: { paperId: p.id, number: p.number, status: p.status },
    after: { status: "withdrawn" },
  });
  return { id: p.id };
}

/** A cancelled booking takes its open papers with it. */
export async function withdrawPapersForBooking(
  tx: Tx,
  actor: AuditActor,
  bookingId: string,
  now = new Date(),
) {
  const rows = await tx
    .update(bookingPapers)
    .set({
      status: "withdrawn",
      withdrawnAt: now,
      withdrawnBy: actor.userId,
      codeHash: null,
      codeExpiresAt: null,
      updatedAt: now,
    })
    .where(
      and(eq(bookingPapers.bookingId, bookingId), inArray(bookingPapers.status, ["draft", "sent"])),
    )
    .returning({ id: bookingPapers.id, number: bookingPapers.number });
  if (rows.length)
    await record(tx, actor, {
      action: "booking_paper.withdraw",
      entityType: "booking",
      entityId: bookingId,
      after: { numbers: rows.map((r) => r.number), reason: "booking_cancelled" },
    });
  return rows.length;
}

export type PaperRow = {
  id: string;
  kind: PaperKind;
  number: string;
  status: PaperStatus;
  templateVersion: number;
  createdAt: Date;
  sentAt: Date | null;
  acceptedAt: Date | null;
  acceptedVia: "sms" | "email" | null;
  declinedAt: Date | null;
  declineReason: string | null;
  withdrawnAt: Date | null;
};

const rowCols = {
  id: bookingPapers.id,
  kind: bookingPapers.kind,
  number: bookingPapers.number,
  status: bookingPapers.status,
  templateVersion: bookingPapers.templateVersion,
  createdAt: bookingPapers.createdAt,
  sentAt: bookingPapers.sentAt,
  acceptedAt: bookingPapers.acceptedAt,
  acceptedVia: bookingPapers.acceptedVia,
  declinedAt: bookingPapers.declinedAt,
  declineReason: bookingPapers.declineReason,
  withdrawnAt: bookingPapers.withdrawnAt,
};

/** The booking's papers, newest first, and what the caller may do. */
export async function papersForBooking(tx: Tx, ctx: Subject, bookingId: string) {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  const rows: PaperRow[] = await tx
    .select(rowCols)
    .from(bookingPapers)
    .where(eq(bookingPapers.bookingId, b.id))
    .orderBy(desc(bookingPapers.createdAt));
  return {
    bookingId: b.id,
    rows,
    hasBuyerLink: !!(await liveLinkFor(tx, b.id)),
    can: { manage: can(ctx, "booking.manage") && b.stage !== "cancelled" },
  };
}

/** Staff: one paper with what its PDF needs. */
export async function paperForStaff(tx: Tx, ctx: Subject, paperId: string) {
  const p = await visiblePaper(tx, ctx, paperId);
  return { paper: p, firm: await firmForPdf(tx) };
}

// ---- The buyer ------------------------------------------------------------------------------------

export type BuyerPaper = {
  id: string;
  kind: PaperKind;
  number: string;
  status: "sent" | "accepted" | "declined";
  sentAt: Date | null;
  acceptedAt: Date | null;
  declinedAt: Date | null;
};

/** Papers the buyer sees on their page: sent ones and their answers. */
export async function papersForBuyer(tx: Tx, bookingId: string): Promise<BuyerPaper[]> {
  const rows = await tx
    .select({
      id: bookingPapers.id,
      kind: bookingPapers.kind,
      number: bookingPapers.number,
      status: bookingPapers.status,
      sentAt: bookingPapers.sentAt,
      acceptedAt: bookingPapers.acceptedAt,
      declinedAt: bookingPapers.declinedAt,
    })
    .from(bookingPapers)
    .where(
      and(
        eq(bookingPapers.bookingId, bookingId),
        inArray(bookingPapers.status, ["sent", "accepted", "declined"]),
      ),
    )
    .orderBy(desc(bookingPapers.sentAt));
  return rows as BuyerPaper[];
}

type BuyerScope = {
  tx: Tx;
  tenantId: string;
  link: NonNullable<Awaited<ReturnType<typeof liveLink>>>;
  paper: typeof bookingPapers.$inferSelect;
};

/** Run `fn` for a paper of this link's booking, with a good session; null when anything is off. */
async function withBuyerPaper<T>(
  token: string,
  session: string | null,
  paperId: string,
  now: Date,
  fn: (s: BuyerScope) => Promise<T>,
): Promise<T | null> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const link = await liveLink(tx, tenantId, token);
    if (!link) return null;
    if (!(await liveSession(tx, tenantId, link.link.id, session, now))) return null;
    const [paper] = await tx
      .select()
      .from(bookingPapers)
      .where(
        and(
          eq(bookingPapers.id, paperId),
          eq(bookingPapers.bookingId, link.link.bookingId),
          inArray(bookingPapers.status, ["sent", "accepted", "declined"]),
        ),
      )
      .limit(1);
    if (!paper) return null;
    return fn({ tx, tenantId, link, paper });
  });
}

/** The buyer opens a paper's PDF. Audited. */
export async function paperForBuyer(
  token: string,
  session: string | null,
  paperId: string,
  meta: Meta,
  now = new Date(),
) {
  return withBuyerPaper(token, session, paperId, now, async ({ tx, tenantId, link, paper }) => {
    await record(tx, systemActor(tenantId, meta), {
      action: "buyer_portal.paper.view",
      entityType: "booking",
      entityId: paper.bookingId,
      after: { paperId: paper.id, number: paper.number, linkId: link.link.id },
    });
    return { paper, firm: await firmForPdf(tx) };
  });
}

export type SendPaperCodeResult =
  | { sent: true; channel: "sms" | "email"; hint: string }
  | { sent: false; reason: "gone" | "closed" | "locked" | "no_contact" | "too_many" };

/**
 * A fresh 6-digit code to accept, to the buyer's mobile (SMS) or, without one, their email. Only
 * its keyed hash is stored. Delivery runs after the commit; `deliver` is injectable for tests.
 */
export async function sendPaperCode(
  token: string,
  session: string | null,
  paperId: string,
  meta: Meta,
  deliver: (
    to: { channel: "sms" | "email"; address: string },
    code: string,
    what: string,
  ) => Promise<void>,
  now = new Date(),
): Promise<SendPaperCodeResult & { code?: string }> {
  const r = await withBuyerPaper(
    token,
    session,
    paperId,
    now,
    async ({ tx, tenantId, link, paper }) => {
      if (paper.status !== "sent") return { sent: false as const, reason: "closed" as const };
      if (isLocked(link.link, now)) return { sent: false as const, reason: "locked" as const };
      const c = await buyerContact(tx, link.leadId);
      const phone = c ? await decryptOptional(tx, tenantId, F.phone, c.phoneEnc) : null;
      const email = !phone && c ? await decryptOptional(tx, tenantId, F.email, c.emailEnc) : null;
      const to = phone
        ? { channel: "sms" as const, address: phone }
        : email
          ? { channel: "email" as const, address: email }
          : null;
      if (!to) return { sent: false as const, reason: "no_contact" as const };
      const windowStart = new Date(now.getTime() - ACCEPT_CODE_WINDOW_MINUTES * MIN_MS);
      const fresh = !paper.codeWindowAt || paper.codeWindowAt < windowStart;
      if (!fresh && paper.codesSent >= MAX_ACCEPT_CODES)
        return { sent: false as const, reason: "too_many" as const };
      const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
      await tx
        .update(bookingPapers)
        .set({
          codeHash: codeHash(tenantId, paper.id, code),
          codeExpiresAt: new Date(now.getTime() + ACCEPT_CODE_MINUTES * MIN_MS),
          codeChannel: to.channel,
          codeWindowAt: fresh ? now : paper.codeWindowAt,
          codesSent: fresh ? 1 : sql`${bookingPapers.codesSent} + 1`,
          updatedAt: now,
        })
        .where(eq(bookingPapers.id, paper.id));
      await record(tx, systemActor(tenantId, meta), {
        action: "buyer_portal.paper.code",
        entityType: "booking",
        entityId: paper.bookingId,
        after: { paperId: paper.id, channel: to.channel },
      });
      return {
        sent: true as const,
        to,
        code,
        what: `${paperTitle(paper.kind).toLowerCase()} ${paper.number}`,
        hint: to.channel === "sms" ? maskPhone(to.address) : maskEmailForBuyer(to.address),
      };
    },
  );
  if (!r) return { sent: false, reason: "gone" };
  if (!r.sent) return r;
  await deliver(r.to, r.code, r.what);
  return { sent: true, channel: r.to.channel, hint: r.hint, code: r.code };
}

export type AnswerResult =
  { ok: true } | { ok: false; reason: "gone" | "closed" | "locked" | "wrong" | "expired" };

/** The buyer typed the code: the paper is accepted, for exactly the content that was sent. */
export async function acceptPaper(
  token: string,
  session: string | null,
  paperId: string,
  code: string,
  meta: Meta,
  now = new Date(),
): Promise<AnswerResult> {
  const r = await withBuyerPaper(
    token,
    session,
    paperId,
    now,
    async ({ tx, tenantId, link, paper }): Promise<AnswerResult> => {
      if (paper.status !== "sent") return { ok: false, reason: "closed" };
      if (isLocked(link.link, now)) return { ok: false, reason: "locked" };
      if (!paper.codeHash || !paper.codeExpiresAt || paper.codeExpiresAt <= now)
        return { ok: false, reason: "expired" };
      const given = Buffer.from(codeHash(tenantId, paper.id, code));
      const stored = Buffer.from(paper.codeHash);
      if (given.length !== stored.length || !timingSafeEqual(given, stored)) {
        const f = await failCheck(tx, tenantId, link.link, meta, now);
        return { ok: false, reason: f.reason };
      }
      // The content must still be what was sent.
      if (paperHash(paper) !== paper.contentHash) return { ok: false, reason: "closed" };
      await tx
        .update(bookingPapers)
        .set({
          status: "accepted",
          acceptedAt: now,
          acceptedVia: paper.codeChannel,
          codeHash: null,
          codeExpiresAt: null,
          updatedAt: now,
        })
        .where(eq(bookingPapers.id, paper.id));
      await record(tx, systemActor(tenantId, meta), {
        action: "booking_paper.accept",
        entityType: "booking",
        entityId: paper.bookingId,
        after: {
          paperId: paper.id,
          number: paper.number,
          via: paper.codeChannel,
          contentHash: paper.contentHash,
          linkId: link.link.id,
        },
      });
      await notifyAnswer(tx, tenantId, paper, "accepted");
      return { ok: true };
    },
  );
  return r ?? { ok: false, reason: "gone" };
}

/** The buyer asks for changes. The reason goes to the booking's agent; not into the audit log. */
export async function declinePaper(
  token: string,
  session: string | null,
  paperId: string,
  reason: string,
  meta: Meta,
  now = new Date(),
): Promise<AnswerResult> {
  const r = await withBuyerPaper(
    token,
    session,
    paperId,
    now,
    async ({ tx, tenantId, link, paper }): Promise<AnswerResult> => {
      if (paper.status !== "sent") return { ok: false, reason: "closed" };
      await tx
        .update(bookingPapers)
        .set({
          status: "declined",
          declinedAt: now,
          declineReason: reason,
          codeHash: null,
          codeExpiresAt: null,
          updatedAt: now,
        })
        .where(eq(bookingPapers.id, paper.id));
      await record(tx, systemActor(tenantId, meta), {
        action: "booking_paper.decline",
        entityType: "booking",
        entityId: paper.bookingId,
        after: {
          paperId: paper.id,
          number: paper.number,
          reasonChars: reason.length,
          linkId: link.link.id,
        },
      });
      await notifyAnswer(tx, tenantId, paper, "declined");
      return { ok: true };
    },
  );
  return r ?? { ok: false, reason: "gone" };
}

async function notifyAnswer(
  tx: Tx,
  tenantId: string,
  paper: typeof bookingPapers.$inferSelect,
  answer: "accepted" | "declined",
) {
  const [b] = await tx
    .select({ ownerId: bookings.ownerId, createdBy: bookings.createdBy })
    .from(bookings)
    .where(eq(bookings.id, paper.bookingId))
    .limit(1);
  await notify(
    tx,
    tenantId,
    [b?.ownerId ?? b?.createdBy, paper.sentBy],
    "paper_answered",
    paper.leadId,
    { number: paper.number, answer, bookingId: paper.bookingId },
  );
}
