import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  contacts,
  leads,
  priceSheets,
  projects,
  quotes,
  tenants,
  tenantSettings,
  towers,
  units,
  users,
} from "@/server/db/schema";
import { blindIndex, decryptField, decryptOptional, encryptField } from "@/server/crypto";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, ForbiddenError, type PolicySubject } from "@/server/policy";
import { queueMessageForLead } from "./followups";
import { rescoreLeads } from "./lead-scores";
import { sheetOf } from "./inventory";
import { addActivity, F, getVisibleLead } from "./leads";
import { financialYear, formatDate, formatINRFull, istDateKey, parseINR } from "@/lib/format";
import { priceUnit } from "@/lib/pricing";
import {
  buildQuote,
  DEFAULT_REGISTRATION_BPS,
  MAX_EXTRAS,
  QUOTE_KEEP_MONTHS,
  QUOTE_LINK_GRACE_DAYS,
  QUOTE_VALID_DAYS,
  quoteBreakdown,
  quoteNumber,
  type QuoteBreakdown,
} from "@/lib/quotes";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";

type Subject = PolicySubject & { tenantId: string };

export const QUOTE_TOKEN = { table: "quotes", column: "token" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const newToken = (tenantId: string) => `${tenantId}.${randomBytes(18).toString("base64url")}`;
export function quoteTokenTenant(token: string): string | null {
  const [tenant, secret, ...rest] = token.split(".");
  if (rest.length || !tenant || !secret || !UUID.test(tenant) || !/^[\w-]{20,40}$/.test(secret))
    return null;
  return tenant;
}
const tokenHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `quote:${token}`);
export const quoteUrl = (appUrl: string, token: string) =>
  new URL(`/q/${token}`, appUrl).toString();

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const optAmount = z
  .string()
  .trim()
  .max(30)
  .transform((v, c) => {
    if (!v) return null;
    const p = parseINR(v);
    if (p === null) {
      c.addIssue({ code: "custom", message: "Enter an amount like 50,000 or 1.5 L." });
      return z.NEVER;
    }
    return p;
  })
  .nullable()
  .optional();
const optPercent = (max: number) =>
  z
    .string()
    .trim()
    .max(10)
    .transform((v, c) => {
      const t = v.replace(/%/g, "").trim();
      if (!t) return null;
      const n = Number(t);
      if (!Number.isFinite(n) || n < 0 || n > max) {
        c.addIssue({ code: "custom", message: `Enter a rate from 0 to ${max} %.` });
        return z.NEVER;
      }
      return Math.round(n * 100);
    })
    .nullable()
    .optional();

// ---- Pricing a flat for a lead ---------------------------------------------------------------------

export const quoteInput = z.object({
  leadId: z.uuid(),
  unitId: z.uuid(),
  discount: optAmount,
  /** Empty: the price list's rate (resale: none). */
  gstPercent: optPercent(28),
  /** Empty: the price list's rate (resale: 4.9 %). */
  stampDutyPercent: optPercent(15),
  /** Gujarat waives the registration fee for women buyers. */
  womanBuyer: z.boolean().default(false),
  extras: z
    .array(
      z.object({
        label: z.string().trim().min(2, "Name the charge.").max(60).pipe(noAadhaar),
        amount: z
          .string()
          .trim()
          .max(30)
          .transform((v, c) => {
            const p = parseINR(v);
            if (p === null || p <= 0n) {
              c.addIssue({ code: "custom", message: "Enter an amount like 50,000." });
              return z.NEVER;
            }
            return p;
          }),
      }),
    )
    .max(MAX_EXTRAS)
    .default([]),
  validDays: z.coerce
    .number()
    .int()
    .refine((d) => (QUOTE_VALID_DAYS as readonly number[]).includes(d), "Pick how long it holds.")
    .default(15),
  note: z
    .string()
    .trim()
    .max(300)
    .pipe(noAadhaar)
    .transform((v) => v || null)
    .nullable()
    .optional(),
});

/** The flat (primary or resale, not rentals), if it can still be quoted. */
async function quotableUnit(tx: Tx, unitId: string) {
  const [u] = await tx
    .select({
      id: units.id,
      projectId: units.projectId,
      listingKind: units.listingKind,
      status: units.status,
      unitNumber: units.unitNumber,
      floor: units.floor,
      bhk: units.bhk,
      carpetSqft: units.carpetSqft,
      superSqft: units.superSqft,
      pricePaise: units.pricePaise,
      towerName: towers.name,
      projectName: projects.name,
      archived: projects.archivedAt,
      society: units.society,
    })
    .from(units)
    .leftJoin(towers, eq(towers.id, units.towerId))
    .leftJoin(projects, eq(projects.id, units.projectId))
    .where(eq(units.id, unitId))
    .limit(1);
  if (!u || u.listingKind === "rental") throw new NotFoundError();
  if (u.archived || !["available", "hold"].includes(u.status))
    throw new ValidationError("This flat is no longer available to quote.");
  return u;
}

async function priceFor(
  tx: Tx,
  input: z.output<typeof quoteInput>,
  u: Awaited<ReturnType<typeof quotableUnit>>,
): Promise<QuoteBreakdown> {
  const [sheetRow] = u.projectId
    ? await tx
        .select()
        .from(priceSheets)
        .where(and(eq(priceSheets.projectId, u.projectId), isNotNull(priceSheets.activatedAt)))
        .limit(1)
    : [];
  const sheet = sheetRow ? sheetOf(sheetRow) : null;
  const price = sheet ? priceUnit(sheet, u) : null;
  const resale = u.listingKind === "resale";
  const options = {
    discountPaise: input.discount ?? 0n,
    gstBps: input.gstPercent ?? (sheet ? sheet.gstBps : resale ? 0 : 500),
    stampDutyBps: input.stampDutyPercent ?? (sheet ? sheet.stampDutyBps : 490),
    registrationBps: input.womanBuyer ? 0 : DEFAULT_REGISTRATION_BPS,
    extras: input.extras.map((e) => ({ label: e.label, amountPaise: e.amount })),
  };
  if (sheet && price) return buildQuote({ source: "sheet", basis: sheet.basis, price }, options);
  if (u.pricePaise && u.pricePaise > 0n)
    return buildQuote({ source: "price", pricePaise: u.pricePaise }, options);
  throw new ValidationError(
    "This flat has no price yet. Add a price list to the project or a price to the flat.",
  );
}

/** The live cost sheet while the agent picks options (nothing is saved). */
export async function previewQuote(tx: Tx, ctx: Subject, input: z.output<typeof quoteInput>) {
  if (!can(ctx, "inventory.read")) throw new ForbiddenError("inventory.read");
  await getVisibleLead(tx, ctx, input.leadId);
  const u = await quotableUnit(tx, input.unitId);
  return { breakdown: await priceFor(tx, input, u) };
}

/** Save a quote: a numbered snapshot of the cost sheet with a secret link for the buyer. */
export async function createQuote(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof quoteInput>,
  appUrl: string,
  now = new Date(),
) {
  if (!can(ctx, "inventory.read")) throw new ForbiddenError("inventory.read");
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  const u = await quotableUnit(tx, input.unitId);
  const b = await priceFor(tx, input, u);
  const today = istDateKey(now);
  const fy = financialYear(today);
  // One number at a time per firm, so two agents never get the same quote number.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quotes:${ctx.tenantId}`}))`);
  const [{ n }] = (await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(quotes)
    .where(sql`${quotes.number} like ${`QT/${fy}/%`}`)) as [{ n: number }];
  const number = quoteNumber(fy, n + 1);
  const token = newToken(ctx.tenantId);
  const id = uuidv7();
  await tx.insert(quotes).values({
    id,
    tenantId: ctx.tenantId,
    number,
    leadId: lead.id,
    unitId: u.id,
    projectId: u.projectId,
    breakdown: b,
    agreementPaise: BigInt(b.agreementPaise),
    totalPaise: BigInt(b.totalPaise),
    validTill: addDays(today, input.validDays),
    note: input.note ?? null,
    tokenHash: tokenHash(ctx.tenantId, token),
    tokenEnc: await encryptField(tx, ctx.tenantId, QUOTE_TOKEN, token),
    createdBy: ctx.userId,
  });
  await addActivity(
    tx,
    ctx.tenantId,
    lead.id,
    ctx.userId,
    "quote",
    {
      quoteId: id,
      number,
      unit: [u.projectName, u.towerName, u.unitNumber].filter(Boolean).join(" · "),
      totalPaise: b.totalPaise,
    },
    false,
  );
  await record(tx, actor, {
    action: "quote.create",
    entityType: "quote",
    entityId: id,
    after: {
      number,
      leadId: lead.id,
      unitId: u.id,
      agreementPaise: b.agreementPaise,
      discountPaise: b.discountPaise,
      gstBps: b.gstBps,
      stampDutyBps: b.stampDutyBps,
      registrationBps: b.registrationBps,
      totalPaise: b.totalPaise,
      validDays: input.validDays,
    },
  });
  return { id, number, url: quoteUrl(appUrl, token) };
}

// ---- Reading --------------------------------------------------------------------------------------

const quoteColumns = {
  q: quotes,
  unitNumber: units.unitNumber,
  bhk: units.bhk,
  floor: units.floor,
  carpetSqft: units.carpetSqft,
  superSqft: units.superSqft,
  unitStatus: units.status,
  listingKind: units.listingKind,
  society: units.society,
  towerName: towers.name,
  projectName: projects.name,
  reraNumber: projects.reraNumber,
  createdByName: users.name,
};

function viewOf(
  r: {
    q: typeof quotes.$inferSelect;
    unitNumber: string | null;
    bhk: number | null;
    floor: number | null;
    carpetSqft: number | null;
    superSqft: number | null;
    unitStatus: string | null;
    listingKind: string | null;
    society: string | null;
    towerName: string | null;
    projectName: string | null;
    reraNumber: string | null;
    createdByName: string | null;
  },
  today: string,
) {
  const b = quoteBreakdown.parse(r.q.breakdown);
  return {
    id: r.q.id,
    number: r.q.number,
    leadId: r.q.leadId,
    unitId: r.q.unitId,
    projectId: r.q.projectId,
    status: r.q.status,
    expired: r.q.status === "open" && r.q.validTill < today,
    breakdown: b,
    agreementPaise: r.q.agreementPaise,
    totalPaise: r.q.totalPaise,
    validTill: r.q.validTill,
    note: r.q.note,
    viewCount: r.q.viewCount,
    lastViewedAt: r.q.lastViewedAt,
    sentAt: r.q.sentAt,
    bookingId: r.q.bookingId,
    createdAt: r.q.createdAt,
    createdByName: r.createdByName,
    unit: {
      projectName: r.projectName,
      towerName: r.towerName,
      unitNumber: r.unitNumber,
      bhk: r.bhk,
      floor: r.floor,
      carpetSqft: r.carpetSqft,
      superSqft: r.superSqft,
      society: r.society,
      reraNumber: r.reraNumber,
      available: r.unitStatus === "available" || r.unitStatus === "hold",
    },
  };
}
export type QuoteView = ReturnType<typeof viewOf>;

function quoteSelect(tx: Tx) {
  return tx
    .select(quoteColumns)
    .from(quotes)
    .leftJoin(units, eq(units.id, quotes.unitId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .leftJoin(projects, eq(projects.id, quotes.projectId))
    .leftJoin(users, eq(users.id, quotes.createdBy));
}

/** A lead's quotes, newest first (the lead must be visible). */
export async function quotesForLead(tx: Tx, ctx: PolicySubject, leadId: string) {
  await getVisibleLead(tx, ctx, leadId);
  const today = istDateKey(new Date());
  const rows = await quoteSelect(tx)
    .where(eq(quotes.leadId, leadId))
    .orderBy(desc(quotes.createdAt))
    .limit(50);
  return rows.map((r) => viewOf(r, today));
}

/** One quote, through its lead's scope (out of scope: not found). */
export async function getQuote(tx: Tx, ctx: PolicySubject, quoteId: string, appUrl: string) {
  const [r] = await quoteSelect(tx).where(eq(quotes.id, quoteId)).limit(1);
  if (!r) throw new NotFoundError();
  const lead = await getVisibleLead(tx, ctx, r.q.leadId);
  const [c] = await tx
    .select({ name: contacts.name, hasEmail: sql<boolean>`${contacts.emailEnc} is not null` })
    .from(contacts)
    .where(eq(contacts.id, lead.contactId));
  const tenantId = (ctx as Subject).tenantId;
  const url =
    r.q.tokenEnc && r.q.status === "open"
      ? quoteUrl(appUrl, await decryptField(tx, tenantId, QUOTE_TOKEN, r.q.tokenEnc))
      : null;
  return {
    quote: viewOf(r, istDateKey(new Date())),
    buyerName: c?.name ?? "",
    buyerHasEmail: !!c?.hasEmail,
    url,
  };
}

// ---- Withdrawing and sending ----------------------------------------------------------------------

export const quoteIdInput = z.object({ quoteId: z.uuid() });

async function ownQuote(tx: Tx, ctx: PolicySubject, quoteId: string) {
  const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  if (!q) throw new NotFoundError();
  const lead = await getVisibleLead(tx, ctx, q.leadId);
  return { q, lead };
}

/** Withdraw an open quote: its link stops working. */
export async function withdrawQuote(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof quoteIdInput>,
) {
  const { q } = await ownQuote(tx, ctx, input.quoteId);
  if (q.status !== "open") throw new ValidationError("Only an open quote can be withdrawn.");
  await tx
    .update(quotes)
    .set({ status: "withdrawn", tokenHash: null, tokenEnc: null })
    .where(eq(quotes.id, q.id));
  await record(tx, actor, {
    action: "quote.withdraw",
    entityType: "quote",
    entityId: q.id,
    before: { status: "open" },
    after: { status: "withdrawn", number: q.number },
  });
  return { ok: true };
}

export const sendQuoteInput = z.discriminatedUnion("via", [
  z.object({ via: z.literal("whatsapp"), quoteId: z.uuid(), templateId: z.uuid() }),
  z.object({ via: z.literal("email"), quoteId: z.uuid() }),
]);

/**
 * Send the quote's link to the buyer: from the firm's WhatsApp with a template (its quote link
 * field), or by email. The email is built here (the address is decrypted with the firm's key) and
 * sent by the caller after the transaction commits.
 */
export async function sendQuote(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof sendQuoteInput>,
  appUrl: string,
) {
  const { q, lead } = await ownQuote(tx, ctx, input.quoteId);
  const today = istDateKey(new Date());
  if (q.status !== "open" || !q.tokenEnc)
    throw new ValidationError("Only an open quote can be sent.");
  if (q.validTill < today)
    throw new ValidationError("This quote has expired. Make a new one with today's prices.");
  const url = quoteUrl(appUrl, await decryptField(tx, ctx.tenantId, QUOTE_TOKEN, q.tokenEnc));
  let email: { to: string; subject: string; text: string } | null = null;
  let messageId: string | null = null;
  if (input.via === "whatsapp") {
    ({ id: messageId } = await queueMessageForLead(
      tx,
      ctx.tenantId,
      actor,
      lead,
      ctx.userId,
      { templateId: input.templateId, custom: [] },
      null,
      { quoteUrl: url },
    ));
  } else {
    const [c] = await tx.select().from(contacts).where(eq(contacts.id, lead.contactId));
    const to =
      c && !c.anonymizedAt ? await decryptOptional(tx, ctx.tenantId, F.email, c.emailEnc) : null;
    if (!to) throw new ValidationError("This lead has no email address.");
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    const [me] = await tx.select({ name: users.name }).from(users).where(eq(users.id, ctx.userId));
    const first = (c!.name.split(/\s+/)[0] ?? "").trim();
    email = {
      to,
      subject: `Your cost sheet ${q.number} from ${firm?.name ?? "us"}`,
      text: [
        `Hello ${first},`,
        "",
        `Here is the cost sheet you asked for: ${formatINRFull(q.totalPaise)} all in, valid till ${formatDate(q.validTill)}.`,
        `See every charge and download it here: ${url}`,
        "",
        me?.name ? `${me.name}, ${firm?.name ?? ""}` : (firm?.name ?? ""),
      ].join("\n"),
    };
    await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "quote", {
      quoteId: q.id,
      number: q.number,
      sent: "email",
    });
  }
  await tx.update(quotes).set({ sentAt: new Date() }).where(eq(quotes.id, q.id));
  await record(tx, actor, {
    action: "quote.send",
    entityType: "quote",
    entityId: q.id,
    after: { via: input.via, number: q.number },
  });
  return { email, messageId };
}

/** A booking for this lead and flat settles its open quotes. */
export async function markQuotesBooked(tx: Tx, leadId: string, unitId: string, bookingId: string) {
  await tx
    .update(quotes)
    .set({ status: "booked", bookingId, tokenHash: null, tokenEnc: null })
    .where(and(eq(quotes.leadId, leadId), eq(quotes.unitId, unitId), eq(quotes.status, "open")));
}

async function firmOf(tx: Tx) {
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

/** Staff: what the quote PDF needs (the quote must be in scope). */
export async function quotePdfForStaff(
  tx: Tx,
  ctx: PolicySubject,
  quoteId: string,
  appUrl: string,
) {
  const d = await getQuote(tx, ctx, quoteId, appUrl);
  const [owner] = await tx
    .select({ name: users.name })
    .from(leads)
    .leftJoin(users, eq(users.id, leads.ownerId))
    .where(eq(leads.id, d.quote.leadId));
  return {
    quote: d.quote,
    buyerName: d.buyerName,
    agentName: owner?.name ?? d.quote.createdByName,
    firm: await firmOf(tx),
  };
}

// ---- The buyer's page ------------------------------------------------------------------------------

/** What the buyer sees: the flat, every line and the firm. No phone, email or other quotes. */
export async function openQuote(token: string, now = new Date(), countView = true) {
  const tenantId = quoteTokenTenant(token);
  if (!tenantId) return { state: "gone" as const };
  return withTenant({ tenantId }, async (tx) => {
    const today = istDateKey(now);
    const [r] = await quoteSelect(tx)
      .where(eq(quotes.tokenHash, tokenHash(tenantId, token)))
      .limit(1);
    if (!r || r.q.status !== "open" || addDays(r.q.validTill, QUOTE_LINK_GRACE_DAYS) < today)
      return { state: "gone" as const };
    if (countView)
      await tx
        .update(quotes)
        .set({ viewCount: sql`${quotes.viewCount} + 1`, lastViewedAt: now })
        .where(eq(quotes.id, r.q.id));
    // M27: the buyer opening their cost sheet warms the lead.
    if (countView) await rescoreLeads(tx, tenantId, [r.q.leadId], now);
    const [lead] = await tx
      .select({ name: contacts.name, ownerName: users.name })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .leftJoin(users, eq(users.id, leads.ownerId))
      .where(eq(leads.id, r.q.leadId));
    const firm = await firmOf(tx);
    const v = viewOf(r, today);
    return {
      state: "open" as const,
      quote: v,
      buyerFirstName: (lead?.name ?? "").split(/\s+/)[0] ?? "",
      agentName: lead?.ownerName ?? r.createdByName ?? null,
      firm,
    };
  });
}

// ---- Retention -------------------------------------------------------------------------------------

/** Quotes that never became a booking go two years after they expired. */
export async function pruneQuotes(tx: Tx, now = new Date()) {
  const cut = new Date(now);
  cut.setUTCMonth(cut.getUTCMonth() - QUOTE_KEEP_MONTHS);
  const r = await tx
    .delete(quotes)
    .where(and(isNull(quotes.bookingId), lt(quotes.validTill, istDateKey(cut))))
    .returning({ id: quotes.id });
  return r.length;
}

export const canQuote = (s: PolicySubject) => can(s, "lead.update") && can(s, "inventory.read");

/** Flats that can be quoted, for the New quote picker (primary and resale; not rentals). */
export async function quotableUnits(tx: Tx) {
  return tx
    .select({
      id: units.id,
      projectId: units.projectId,
      projectName: projects.name,
      towerName: towers.name,
      unitNumber: units.unitNumber,
      bhk: units.bhk,
      floor: units.floor,
      society: units.society,
      listingKind: units.listingKind,
      status: units.status,
    })
    .from(units)
    .leftJoin(towers, eq(towers.id, units.towerId))
    .leftJoin(projects, eq(projects.id, units.projectId))
    .where(
      and(
        sql`${units.listingKind} <> 'rental'`,
        sql`${units.status} in ('available', 'hold')`,
        isNull(projects.archivedAt),
      ),
    )
    .orderBy(projects.name, towers.name, units.unitNumber)
    .limit(1500);
}
