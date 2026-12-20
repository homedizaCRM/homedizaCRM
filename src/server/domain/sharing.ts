import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptField, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  inventoryShares,
  partnerHoldRequests,
  partnerLinks,
  priceSheets,
  projects,
  tenants,
  towers,
  units,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { PolicySubject } from "@/server/policy";
import { priceUnit } from "@/lib/pricing";
import {
  MAX_LINKS_PER_PROJECT,
  MAX_PARTNER_LINKS,
  MAX_PENDING_PER_LINK,
  PARTNER_HOLD_HOURS,
  SHARE_LINK_DAYS,
  partnerStatus,
  tokenFromPaste,
  type HoldRequestStatus,
  type PartnerStatus,
} from "@/lib/sharing";
import { uuidv7 } from "@/lib/uuid";
import { freeText, noAadhaar } from "@/lib/validation";
import { effectiveStatus, getProjectRow, holdUnit, sheetOf } from "./inventory";
import { shareTokenTenant } from "./matching";
import { notify } from "./notifications";
import { membersWith } from "./routing";

type Subject = PolicySubject & { tenantId: string };

/** Where the encrypted copies of a token live (part of the encryption context). */
export const SHARE_TOKEN = { table: "inventory_shares", column: "token" } as const;
export const PARTNER_TOKEN = { table: "partner_links", column: "token" } as const;

export const liveHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `live:${token}`);
export const partnerHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `partner:${token}`);

export const liveUrl = (appUrl: string, token: string) =>
  new URL(`/live/${token}`, appUrl).toString();

const DAY_MS = 86_400_000;
const LINK_GONE = "This link no longer works. It may have ended or been switched off.";

// ---- Sharing firm: links -------------------------------------------------------------------------

export const createLinkInput = z.object({
  projectId: z.uuid(),
  partnerName: freeText(120).pipe(z.string().min(1, "Say who the link is for.")),
  days: z.coerce
    .number()
    .int()
    .refine((d) => (SHARE_LINK_DAYS as readonly number[]).includes(d), "Pick how long it works.")
    .default(90),
  showPrices: z.boolean().default(true),
  allowHolds: z.boolean().default(true),
});

export async function createInventoryShare(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof createLinkInput>,
  appUrl: string,
  now = new Date(),
) {
  const p = await getProjectRow(tx, input.projectId);
  if (p.archivedAt) throw new ValidationError("This project is archived.");
  const [n] = await tx
    .select({ n: count() })
    .from(inventoryShares)
    .where(and(eq(inventoryShares.projectId, p.id), isNull(inventoryShares.revokedAt)));
  if ((n?.n ?? 0) >= MAX_LINKS_PER_PROJECT)
    throw new ValidationError(`A project can have up to ${MAX_LINKS_PER_PROJECT} live links.`);
  const token = `${ctx.tenantId}.${randomBytes(24).toString("base64url")}`;
  const id = uuidv7();
  await tx.insert(inventoryShares).values({
    id,
    tenantId: ctx.tenantId,
    projectId: p.id,
    partnerName: input.partnerName,
    tokenHash: liveHash(ctx.tenantId, token),
    tokenEnc: await encryptField(tx, ctx.tenantId, SHARE_TOKEN, token),
    showPrices: input.showPrices,
    allowHolds: input.allowHolds,
    expiresAt: new Date(now.getTime() + input.days * DAY_MS),
    createdBy: ctx.userId,
    createdAt: now,
  });
  // The token itself never goes into the audit log.
  await record(tx, actor, {
    action: "inventory_share.create",
    entityType: "inventory_share",
    entityId: id,
    after: {
      projectId: p.id,
      partnerName: input.partnerName,
      days: input.days,
      showPrices: input.showPrices,
      allowHolds: input.allowHolds,
    },
  });
  return { id, url: liveUrl(appUrl, token) };
}

async function getShare(tx: Tx, id: string) {
  const [s] = await tx.select().from(inventoryShares).where(eq(inventoryShares.id, id));
  if (!s) throw new NotFoundError();
  return s;
}

/** The link again, for the sharing firm to copy. */
export async function shareUrlFor(tx: Tx, tenantId: string, tokenEnc: string, appUrl: string) {
  return liveUrl(appUrl, await decryptField(tx, tenantId, SHARE_TOKEN, tokenEnc));
}

export const shareOptionsInput = z.object({
  id: z.uuid(),
  showPrices: z.boolean(),
  allowHolds: z.boolean(),
});

export async function setShareOptions(
  tx: Tx,
  actor: AuditActor,
  input: z.output<typeof shareOptionsInput>,
) {
  const s = await getShare(tx, input.id);
  if (s.revokedAt) throw new ValidationError("This link is switched off.");
  await tx
    .update(inventoryShares)
    .set({ showPrices: input.showPrices, allowHolds: input.allowHolds, updatedAt: new Date() })
    .where(eq(inventoryShares.id, s.id));
  await record(tx, actor, {
    action: "inventory_share.update",
    entityType: "inventory_share",
    entityId: s.id,
    before: { showPrices: s.showPrices, allowHolds: s.allowHolds },
    after: { showPrices: input.showPrices, allowHolds: input.allowHolds },
  });
  return { id: s.id };
}

/** Switch a link off for good. Requests still waiting are declined. */
export async function revokeInventoryShare(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  id: string,
  now = new Date(),
) {
  const s = await getShare(tx, id);
  if (s.revokedAt) return { id: s.id };
  await tx
    .update(inventoryShares)
    .set({ revokedAt: now, updatedAt: now })
    .where(eq(inventoryShares.id, s.id));
  const declined = await tx
    .update(partnerHoldRequests)
    .set({
      status: "declined",
      decidedAt: now,
      decidedBy: ctx.userId,
      declineReason: "The link was switched off.",
    })
    .where(and(eq(partnerHoldRequests.shareId, s.id), eq(partnerHoldRequests.status, "pending")))
    .returning({ id: partnerHoldRequests.id });
  await record(tx, actor, {
    action: "inventory_share.revoke",
    entityType: "inventory_share",
    entityId: s.id,
    before: { revokedAt: null },
    after: { revokedAt: now.toISOString(), requestsDeclined: declined.length },
  });
  return { id: s.id };
}

// ---- The live view (read with the sharing firm's rights, found by token) ---------------------------

export type LiveUnit = {
  id: string;
  unitNumber: string;
  floor: number | null;
  bhk: number | null;
  carpetSqft: number | null;
  superSqft: number | null;
  facing: string | null;
  status: PartnerStatus;
  pricePaise: bigint | null;
  allInPaise: bigint | null;
};

export type LiveView = {
  firmName: string;
  partnerName: string;
  project: {
    name: string;
    locality: string;
    city: string;
    reraNumber: string | null;
    possessionDate: string | null;
  };
  showPrices: boolean;
  allowHolds: boolean;
  expiresAt: Date;
  towers: { id: string | null; name: string | null; units: LiveUnit[] }[];
  counts: Record<PartnerStatus, number>;
  at: Date;
};

type Share = typeof inventoryShares.$inferSelect;

/** A link that works now: found by its blind index inside the firm the token names. */
async function liveShare(tx: Tx, tenantId: string, token: string, now: Date) {
  const [s] = await tx
    .select()
    .from(inventoryShares)
    .where(
      and(
        eq(inventoryShares.tokenHash, liveHash(tenantId, token)),
        isNull(inventoryShares.revokedAt),
        gt(inventoryShares.expiresAt, now),
      ),
    )
    .limit(1);
  return s ?? null;
}

/** The shared project's flats, as a partner may see them: status and (if allowed) prices only. */
async function liveView(tx: Tx, share: Share, now: Date): Promise<LiveView | null> {
  const [p] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.id, share.projectId), isNull(projects.archivedAt)));
  if (!p) return null;
  const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
  const ts = await tx
    .select({ id: towers.id, name: towers.name })
    .from(towers)
    .where(eq(towers.projectId, p.id))
    .orderBy(asc(towers.position), asc(towers.name));
  const rows = await tx
    .select({
      id: units.id,
      towerId: units.towerId,
      unitNumber: units.unitNumber,
      floor: units.floor,
      bhk: units.bhk,
      carpetSqft: units.carpetSqft,
      superSqft: units.superSqft,
      facing: units.facing,
      pricePaise: units.pricePaise,
      status: effectiveStatus,
    })
    .from(units)
    .where(and(eq(units.projectId, p.id), eq(units.listingKind, "primary")))
    .orderBy(asc(units.floor), asc(units.unitNumber));
  const [sheet] = share.showPrices
    ? await tx
        .select()
        .from(priceSheets)
        .where(and(eq(priceSheets.projectId, p.id), sql`${priceSheets.activatedAt} is not null`))
        .orderBy(desc(priceSheets.activatedAt))
        .limit(1)
    : [];
  const counts: Record<PartnerStatus, number> = {
    available: 0,
    on_hold: 0,
    booked: 0,
    not_offered: 0,
  };
  const list = rows.map((r): LiveUnit & { towerId: string | null } => {
    const status = partnerStatus(r.status);
    counts[status]++;
    const priced =
      share.showPrices && sheet
        ? priceUnit(sheetOf(sheet), {
            carpetSqft: r.carpetSqft,
            superSqft: r.superSqft,
            floor: r.floor,
          })
        : null;
    return {
      id: r.id,
      towerId: r.towerId,
      unitNumber: r.unitNumber,
      floor: r.floor,
      bhk: r.bhk,
      carpetSqft: r.carpetSqft,
      superSqft: r.superSqft,
      facing: r.facing,
      status,
      pricePaise: share.showPrices ? r.pricePaise : null,
      allInPaise: priced?.totalPaise ?? null,
    };
  });
  const strip = ({ towerId: _t, ...u }: LiveUnit & { towerId: string | null }): LiveUnit => u;
  const grouped: LiveView["towers"] = ts.map((t) => ({
    id: t.id,
    name: t.name,
    units: list.filter((u) => u.towerId === t.id).map(strip),
  }));
  const loose = list.filter((u) => !u.towerId || !ts.some((t) => t.id === u.towerId));
  if (loose.length) grouped.push({ id: null, name: null, units: loose.map(strip) });
  return {
    firmName: firm?.name ?? "",
    partnerName: share.partnerName,
    project: {
      name: p.name,
      locality: p.locality,
      city: p.city,
      reraNumber: p.reraNumber,
      possessionDate: p.possessionDate,
    },
    showPrices: share.showPrices,
    allowHolds: share.allowHolds,
    expiresAt: share.expiresAt,
    towers: grouped.filter((g) => g.units.length),
    counts,
    at: now,
  };
}

/**
 * The public live page. The firm comes only from the token, and is trusted only once a working
 * link with that token's blind index exists inside it (under RLS). Views are counted; the audit
 * log notes a view at most once an hour per link, since the page refreshes itself.
 */
export async function openLivePage(
  token: string,
  meta: { ip: string | null; userAgent: string | null; requestId: string | null },
  now = new Date(),
): Promise<LiveView | null> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const s = await liveShare(tx, tenantId, token, now);
    if (!s) return null;
    await tx
      .update(inventoryShares)
      .set({ viewCount: sql`${inventoryShares.viewCount} + 1`, lastViewedAt: now })
      .where(eq(inventoryShares.id, s.id));
    if (!s.lastViewedAt || now.getTime() - s.lastViewedAt.getTime() > 3_600_000)
      await record(
        tx,
        { tenantId, userId: null, kind: "system", ...meta },
        { action: "inventory_share.view", entityType: "inventory_share", entityId: s.id },
      );
    return liveView(tx, s, now);
  });
}

// ---- Partner firm: saved links --------------------------------------------------------------------

export const addPartnerLinkInput = z.object({
  link: z.string().trim().min(10).max(400),
  label: freeText(120).optional(),
});

/** Read the sharing firm's side of a link, with that firm's rights. Null when it no longer works. */
function withSharer<T>(
  token: string,
  now: Date,
  fn: (tx: Tx, share: Share, sharerId: string) => Promise<T>,
): Promise<T | null> {
  const sharerId = shareTokenTenant(token);
  if (!sharerId) return Promise.resolve(null);
  return withTenant({ tenantId: sharerId }, async (tx) => {
    const s = await liveShare(tx, sharerId, token, now);
    return s ? fn(tx, s, sharerId) : null;
  });
}

export async function addPartnerLink(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof addPartnerLinkInput>,
  now = new Date(),
) {
  const token = tokenFromPaste(input.link);
  const bad = (m: string) => new ValidationError(m, { link: [m] });
  if (!token || !shareTokenTenant(token))
    throw bad("This doesn't look like a live availability link.");
  if (shareTokenTenant(token) === ctx.tenantId) throw bad("This link is from your own firm.");
  const [n] = await tx.select({ n: count() }).from(partnerLinks);
  if ((n?.n ?? 0) >= MAX_PARTNER_LINKS)
    throw bad(`A firm can keep up to ${MAX_PARTNER_LINKS} partner links.`);
  const about = await withSharer(token, now, async (sx, s) => {
    const [p] = await sx
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, s.projectId));
    const [firm] = await sx.select({ name: tenants.name }).from(tenants).limit(1);
    return { project: p?.name ?? "", firm: firm?.name ?? "" };
  });
  if (!about) throw bad(LINK_GONE);
  const label = input.label || `${about.project} · ${about.firm}`.slice(0, 120);
  const id = uuidv7();
  const made = await tx
    .insert(partnerLinks)
    .values({
      id,
      tenantId: ctx.tenantId,
      label,
      tokenEnc: await encryptField(tx, ctx.tenantId, PARTNER_TOKEN, token),
      tokenHash: partnerHash(ctx.tenantId, token),
      addedBy: ctx.userId,
    })
    .onConflictDoNothing()
    .returning({ id: partnerLinks.id });
  if (!made.length) throw bad("You have already added this link.");
  await record(tx, actor, {
    action: "partner_link.add",
    entityType: "partner_link",
    entityId: id,
    after: { label },
  });
  return { id };
}

export async function removePartnerLink(tx: Tx, actor: AuditActor, id: string) {
  const [l] = await tx.select().from(partnerLinks).where(eq(partnerLinks.id, id));
  if (!l) throw new NotFoundError();
  await tx.delete(partnerLinks).where(eq(partnerLinks.id, l.id));
  await record(tx, actor, {
    action: "partner_link.remove",
    entityType: "partner_link",
    entityId: l.id,
    before: { label: l.label },
  });
  return { ok: true };
}

async function linkToken(tx: Tx, tenantId: string, id: string) {
  const [l] = await tx.select().from(partnerLinks).where(eq(partnerLinks.id, id));
  if (!l) throw new NotFoundError();
  return { link: l, token: await decryptField(tx, tenantId, PARTNER_TOKEN, l.tokenEnc) };
}

export type PartnerRequest = {
  id: string;
  unitId: string;
  unitNumber: string;
  requesterName: string;
  hours: number;
  status: HoldRequestStatus;
  declineReason: string | null;
  holdUntil: Date | null;
  createdAt: Date;
};

/**
 * A partner link opened inside the partner firm: the live view and the hold requests made through
 * this link (the link is the partner firm's own; the sharing firm gives one link per partner).
 */
export async function openPartnerLink(tx: Tx, ctx: Subject, id: string, now = new Date()) {
  const { link, token } = await linkToken(tx, ctx.tenantId, id);
  const live = await withSharer(token, now, async (sx, s) => {
    const view = await liveView(sx, s, now);
    if (!view) return null;
    const requests: PartnerRequest[] = await sx
      .select({
        id: partnerHoldRequests.id,
        unitId: partnerHoldRequests.unitId,
        unitNumber: units.unitNumber,
        requesterName: partnerHoldRequests.requesterName,
        hours: partnerHoldRequests.hours,
        status: partnerHoldRequests.status,
        declineReason: partnerHoldRequests.declineReason,
        holdUntil: partnerHoldRequests.holdUntil,
        createdAt: partnerHoldRequests.createdAt,
      })
      .from(partnerHoldRequests)
      .innerJoin(units, eq(units.id, partnerHoldRequests.unitId))
      .where(
        and(
          eq(partnerHoldRequests.shareId, s.id),
          gt(partnerHoldRequests.createdAt, new Date(now.getTime() - 30 * DAY_MS)),
        ),
      )
      .orderBy(desc(partnerHoldRequests.createdAt))
      .limit(50);
    return { view, requests };
  });
  return { link: { id: link.id, label: link.label, createdAt: link.createdAt }, live };
}

export const partnerHoldInput = z.object({
  linkId: z.uuid(),
  unitId: z.uuid(),
  hours: z.coerce
    .number()
    .int()
    .refine((h) => (PARTNER_HOLD_HOURS as readonly number[]).includes(h), "Pick a hold time.")
    .default(48),
  note: freeText(200).pipe(noAadhaar).optional(),
});

/**
 * A partner firm asks the sharing firm to hold a flat. Written into the sharing firm (found by the
 * token, under its RLS) with the asker's name and firm, and announced to whoever there may decide.
 * The partner firm's audit log notes the request too.
 */
export async function requestPartnerHold(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof partnerHoldInput>,
  now = new Date(),
) {
  const { link, token } = await linkToken(tx, ctx.tenantId, input.linkId);
  const [me] = await tx.select({ name: users.name }).from(users).where(eq(users.id, ctx.userId));
  const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
  const requesterName = (me?.name ?? "").slice(0, 120) || "—";
  const requesterFirm = (firm?.name ?? "").slice(0, 160) || "—";
  const made = await withSharer(token, now, async (sx, s, sharerId) => {
    if (!s.allowHolds) throw new ValidationError("This firm does not take hold requests here.");
    const [u] = await sx
      .select({ id: units.id, unitNumber: units.unitNumber, status: effectiveStatus })
      .from(units)
      .where(
        and(
          eq(units.id, input.unitId),
          eq(units.projectId, s.projectId),
          eq(units.listingKind, "primary"),
        ),
      );
    if (!u) throw new NotFoundError();
    if (u.status !== "available") throw new ValidationError("This flat is no longer available.");
    const [p] = await sx
      .select({ n: count() })
      .from(partnerHoldRequests)
      .where(and(eq(partnerHoldRequests.shareId, s.id), eq(partnerHoldRequests.status, "pending")));
    if ((p?.n ?? 0) >= MAX_PENDING_PER_LINK)
      throw new ValidationError(
        "Too many requests are waiting. Ask the firm to answer them first.",
      );
    const id = uuidv7();
    const ins = await sx
      .insert(partnerHoldRequests)
      .values({
        id,
        tenantId: sharerId,
        shareId: s.id,
        unitId: u.id,
        requesterName,
        requesterFirm,
        hours: input.hours,
        note: input.note || null,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: partnerHoldRequests.id });
    if (!ins.length) throw new ValidationError("You have already asked to hold this flat.");
    const deciders = await membersWith(sx, "inventory.share");
    await notify(sx, sharerId, [...deciders, s.createdBy], "hold_request", null, {
      projectId: s.projectId,
      detail: `${requesterFirm} · ${u.unitNumber}`.slice(0, 140),
    });
    await record(
      sx,
      { tenantId: sharerId, userId: null, kind: "system", requestId: actor.requestId },
      {
        action: "hold_request.create",
        entityType: "partner_hold_request",
        entityId: id,
        after: { shareId: s.id, unitId: u.id, hours: input.hours, requesterFirm },
      },
    );
    return { id, unitNumber: u.unitNumber };
  });
  if (!made) throw new ValidationError(LINK_GONE);
  await record(tx, actor, {
    action: "partner_hold.request",
    entityType: "partner_link",
    entityId: link.id,
    after: { unitNumber: made.unitNumber, hours: input.hours },
  });
  return { id: made.id };
}

// ---- Sharing firm: deciding requests --------------------------------------------------------------

export const decideInput = z.object({
  id: z.uuid(),
  approve: z.boolean(),
  reason: freeText(200).pipe(noAadhaar).optional(),
});

export async function decideHoldRequest(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof decideInput>,
  now = new Date(),
) {
  const [r] = await tx
    .select()
    .from(partnerHoldRequests)
    .where(eq(partnerHoldRequests.id, input.id))
    .for("update");
  if (!r) throw new NotFoundError();
  if (r.status !== "pending") throw new ValidationError("This request has already been answered.");
  let holdUntil: Date | null = null;
  if (input.approve) {
    const share = await getShare(tx, r.shareId);
    if (share.revokedAt) throw new ValidationError("This link is switched off.");
    const held = await holdUnit(
      tx,
      ctx,
      actor,
      {
        unitId: r.unitId,
        hours: r.hours,
        note: `For ${r.requesterFirm} (${r.requesterName})`.slice(0, 200),
      },
      now,
    );
    holdUntil = held.holdUntil;
  }
  await tx
    .update(partnerHoldRequests)
    .set({
      status: input.approve ? "approved" : "declined",
      decidedBy: ctx.userId,
      decidedAt: now,
      declineReason: input.approve ? null : input.reason || null,
      holdUntil,
    })
    .where(eq(partnerHoldRequests.id, r.id));
  await record(tx, actor, {
    action: input.approve ? "hold_request.approve" : "hold_request.decline",
    entityType: "partner_hold_request",
    entityId: r.id,
    before: { status: "pending" },
    after: {
      status: input.approve ? "approved" : "declined",
      unitId: r.unitId,
      holdUntil: holdUntil?.toISOString() ?? null,
    },
  });
  return { id: r.id, holdUntil };
}

// ---- Retention ------------------------------------------------------------------------------------

/**
 * Answered hold requests (a partner staff member's name and firm) go after 180 days; links that
 * ended or were switched off a year ago go with their requests.
 */
export async function pruneSharing(tx: Tx, now = new Date()) {
  const requests = await tx
    .delete(partnerHoldRequests)
    .where(
      and(
        inArray(partnerHoldRequests.status, ["approved", "declined"]),
        lt(partnerHoldRequests.decidedAt, new Date(now.getTime() - 180 * DAY_MS)),
      ),
    )
    .returning({ id: partnerHoldRequests.id });
  const yearAgo = new Date(now.getTime() - 365 * DAY_MS);
  const links = await tx
    .delete(inventoryShares)
    .where(or(lt(inventoryShares.revokedAt, yearAgo), lt(inventoryShares.expiresAt, yearAgo)))
    .returning({ id: inventoryShares.id });
  return { requests: requests.length, links: links.length };
}
