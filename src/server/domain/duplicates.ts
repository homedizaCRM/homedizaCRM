import "server-only";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { withTenant, type Tx } from "@/server/db/client";
import {
  contacts,
  duplicatePairs,
  leads,
  pipelineStages,
  tenantSettings,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { TenantContext } from "@/server/context";
import { DUPLICATE_REASONS, MAX_GROUP, nameKey, type DuplicateReason } from "@/lib/duplicates";
import { maskEmail } from "@/lib/phone";
import { uuidv7 } from "@/lib/uuid";
import { decryptOptional } from "@/server/crypto";
import { F, leadVisible, maskedPhoneOf, mergeLeads } from "./leads";

/**
 * M35 duplicate cleanup. A daily scan pairs leads that look like the same buyer: the same contact
 * with two leads, a shared phone (primary or alternate) or email blind index, or the same full
 * name. Pairs are reviewed side by side, then merged (keeping all history) or dismissed for good.
 */

const RANK: Record<DuplicateReason, number> = Object.fromEntries(
  DUPLICATE_REASONS.map((r, i) => [r, i]),
) as Record<DuplicateReason, number>;
const SCAN_EVERY_MS = 20 * 3_600_000;

/** Find pairs and keep the list current. Runs inside the firm's transaction. */
export async function scanDuplicates(tx: Tx, tenantId: string, now = new Date()) {
  const rows = await tx
    .select({
      id: leads.id,
      contactId: leads.contactId,
      open: sql<boolean>`${leads.closedAt} IS NULL`,
      name: contacts.name,
      phoneHash: contacts.phoneHash,
      altPhoneHash: contacts.altPhoneHash,
      emailHash: contacts.emailHash,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(and(isNull(leads.deletedAt), isNull(leads.mergedIntoId), isNull(contacts.anonymizedAt)))
    .limit(50_000);
  const open = new Map(rows.map((r) => [r.id, r.open]));

  const groups = new Map<string, { reason: DuplicateReason; ids: Set<string> }>();
  const add = (key: string | null, reason: DuplicateReason, id: string) => {
    if (!key) return;
    const k = `${reason}:${key}`;
    const g = groups.get(k) ?? { reason, ids: new Set<string>() };
    g.ids.add(id);
    groups.set(k, g);
  };
  for (const r of rows) {
    add(r.contactId, "same_contact", r.id);
    add(r.phoneHash, "phone", r.id);
    add(r.altPhoneHash, "phone", r.id);
    add(r.emailHash, "email", r.id);
    add(nameKey(r.name), "name", r.id);
  }

  const found = new Map<string, DuplicateReason>();
  for (const g of groups.values()) {
    const ids = [...g.ids].sort();
    if (ids.length < 2 || ids.length > MAX_GROUP) continue;
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = [ids[i]!, ids[j]!];
        // At least one of the two is still open: two closed leads are history, not clutter.
        if (!open.get(a) && !open.get(b)) continue;
        const k = `${a}|${b}`;
        const had = found.get(k);
        if (!had || RANK[g.reason] < RANK[had]) found.set(k, g.reason);
      }
  }

  const existing = await tx
    .select({
      id: duplicatePairs.id,
      a: duplicatePairs.leadA,
      b: duplicatePairs.leadB,
      status: duplicatePairs.status,
      reason: duplicatePairs.reason,
    })
    .from(duplicatePairs);
  const byKey = new Map(existing.map((e) => [`${e.a}|${e.b}`, e]));
  let added = 0;
  const fresh: (typeof duplicatePairs.$inferInsert)[] = [];
  for (const [k, reason] of found) {
    const e = byKey.get(k);
    if (e) {
      if (e.status === "gone")
        await tx
          .update(duplicatePairs)
          .set({ status: "open", reason })
          .where(eq(duplicatePairs.id, e.id));
      else if (e.status === "open" && e.reason !== reason)
        await tx.update(duplicatePairs).set({ reason }).where(eq(duplicatePairs.id, e.id));
      continue;
    }
    const [a, b] = k.split("|") as [string, string];
    fresh.push({ id: uuidv7(), tenantId, leadA: a, leadB: b, reason });
  }
  for (let i = 0; i < fresh.length; i += 500) {
    await tx
      .insert(duplicatePairs)
      .values(fresh.slice(i, i + 500))
      .onConflictDoNothing();
    added += Math.min(500, fresh.length - i);
  }
  // Open pairs that no longer match (a lead was merged, deleted or changed) drop off the list.
  const gone = existing
    .filter((e) => e.status === "open" && !found.has(`${e.a}|${e.b}`))
    .map((e) => e.id);
  for (let i = 0; i < gone.length; i += 500)
    await tx
      .update(duplicatePairs)
      .set({ status: "gone" })
      .where(inArray(duplicatePairs.id, gone.slice(i, i + 500)));
  await tx
    .insert(tenantSettings)
    .values({ tenantId, duplicateScanAt: now })
    .onConflictDoUpdate({ target: tenantSettings.tenantId, set: { duplicateScanAt: now } });
  return { found: found.size, added, gone: gone.length };
}

/** The daily scan for one firm (worker sweep and morning cron); skips if it ran recently. */
export async function scanDuplicatesIfDue(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const [s] = await tx
      .select({ at: tenantSettings.duplicateScanAt })
      .from(tenantSettings)
      .limit(1);
    if (s?.at && now.getTime() - s.at.getTime() < SCAN_EVERY_MS) return null;
    return scanDuplicates(tx, tenantId, now);
  });
}

// ---- The review list ---------------------------------------------------------------------------------

type LeadCard = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  stageName: string;
  stageCategory: string;
  ownerName: string | null;
  source: string;
  createdAt: Date;
  lastActivityAt: Date;
  closed: boolean;
  counts: { notes: number; activities: number; visits: number; tasks: number };
};

/** Open pairs where the caller can see both leads, strongest reason first, with both sides. */
export async function duplicateList(tx: Tx, ctx: TenantContext) {
  const pairs = await tx
    .select()
    .from(duplicatePairs)
    .where(eq(duplicatePairs.status, "open"))
    .orderBy(
      sql`array_position(ARRAY['same_contact','phone','email','name'], ${duplicatePairs.reason})`,
      desc(duplicatePairs.createdAt),
    )
    .limit(400);
  const ids = [...new Set(pairs.flatMap((p) => [p.leadA, p.leadB]))];
  if (!ids.length) return { pairs: [], total: 0, lastScanAt: await lastScan(tx) };
  const ls = await tx
    .select({
      id: leads.id,
      name: contacts.name,
      phoneEnc: contacts.phoneEnc,
      emailEnc: contacts.emailEnc,
      stageName: pipelineStages.name,
      stageCategory: pipelineStages.category,
      ownerName: users.name,
      source: leads.source,
      createdAt: leads.createdAt,
      lastActivityAt: leads.lastActivityAt,
      closedAt: leads.closedAt,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .leftJoin(users, eq(users.id, leads.ownerId))
    .where(and(inArray(leads.id, ids), leadVisible(ctx)));
  const visible = new Set(ls.map((l) => l.id));
  const shown = pairs.filter((p) => visible.has(p.leadA) && visible.has(p.leadB)).slice(0, 100);
  const need = [...new Set(shown.flatMap((p) => [p.leadA, p.leadB]))];
  const countsRows = need.length
    ? (
        await tx.execute<{
          id: string;
          notes: number;
          acts: number;
          visits: number;
          tasks: number;
        }>(sql`
          SELECT l.id,
            (SELECT count(*)::int FROM notes n WHERE n.lead_id = l.id) AS notes,
            (SELECT count(*)::int FROM activities a WHERE a.lead_id = l.id) AS acts,
            (SELECT count(*)::int FROM site_visits v WHERE v.lead_id = l.id) AS visits,
            (SELECT count(*)::int FROM tasks t WHERE t.lead_id = l.id) AS tasks
          FROM leads l WHERE l.id IN (${sql.join(
            need.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`)
      ).rows
    : [];
  const cnt = new Map(countsRows.map((r) => [r.id, r]));
  const cards = new Map<string, LeadCard>();
  for (const l of ls)
    if (need.includes(l.id)) {
      const email = await decryptOptional(tx, ctx.tenantId, F.email, l.emailEnc);
      cards.set(l.id, {
        id: l.id,
        name: l.name,
        // Masked on the server: the review never needs the full number.
        phone: await maskedPhoneOf(tx, ctx.tenantId, l.phoneEnc),
        email: email ? maskEmail(email) : null,
        stageName: l.stageName,
        stageCategory: l.stageCategory,
        ownerName: l.ownerName,
        source: l.source,
        createdAt: l.createdAt,
        lastActivityAt: l.lastActivityAt,
        closed: !!l.closedAt,
        counts: {
          notes: cnt.get(l.id)?.notes ?? 0,
          activities: cnt.get(l.id)?.acts ?? 0,
          visits: cnt.get(l.id)?.visits ?? 0,
          tasks: cnt.get(l.id)?.tasks ?? 0,
        },
      });
    }
  return {
    pairs: shown.map((p) => {
      const a = cards.get(p.leadA)!;
      const b = cards.get(p.leadB)!;
      // Suggest keeping the one with more history, then the older one.
      const weight = (c: LeadCard) =>
        c.counts.activities + c.counts.notes * 2 + c.counts.visits * 5 + (c.closed ? 0 : 3);
      const keep =
        weight(a) !== weight(b)
          ? weight(a) > weight(b)
            ? a.id
            : b.id
          : a.createdAt <= b.createdAt
            ? a.id
            : b.id;
      return { id: p.id, reason: p.reason, a, b, suggestKeep: keep };
    }),
    total: shown.length,
    lastScanAt: await lastScan(tx),
  };
}
export type DuplicateListData = Awaited<ReturnType<typeof duplicateList>>;

async function lastScan(tx: Tx) {
  const [s] = await tx.select({ at: tenantSettings.duplicateScanAt }).from(tenantSettings).limit(1);
  return s?.at ?? null;
}

/** How many open pairs the caller can act on (for the Leads page link). */
export async function duplicateCount(tx: Tx, ctx: TenantContext) {
  const r = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM duplicate_pairs p
    WHERE p.status = 'open'
      AND EXISTS (SELECT 1 FROM leads WHERE leads.id = p.lead_a AND ${leadVisible(ctx)})
      AND EXISTS (SELECT 1 FROM leads WHERE leads.id = p.lead_b AND ${leadVisible(ctx)})`);
  return r.rows[0]?.n ?? 0;
}

// ---- Decisions ---------------------------------------------------------------------------------------

async function openPair(tx: Tx, ctx: TenantContext, pairId: string) {
  const [p] = await tx.select().from(duplicatePairs).where(eq(duplicatePairs.id, pairId)).limit(1);
  if (!p) throw new NotFoundError();
  const vis = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(and(inArray(leads.id, [p.leadA, p.leadB]), leadVisible(ctx)));
  if (vis.length !== 2) throw new NotFoundError();
  if (p.status !== "open") throw new ValidationError("Someone already dealt with this pair.");
  return p;
}

export const mergePairInput = z.object({ pairId: z.uuid(), keepLeadId: z.uuid() });

export async function mergePair(
  tx: Tx,
  ctx: TenantContext,
  actor: AuditActor,
  input: z.output<typeof mergePairInput>,
  now = new Date(),
) {
  const p = await openPair(tx, ctx, input.pairId);
  if (input.keepLeadId !== p.leadA && input.keepLeadId !== p.leadB)
    throw new ValidationError("Pick one of the two leads to keep.");
  const gone = input.keepLeadId === p.leadA ? p.leadB : p.leadA;
  await mergeLeads(tx, ctx, actor, input.keepLeadId, gone);
  await tx
    .update(duplicatePairs)
    .set({ status: "merged", decidedBy: ctx.userId, decidedAt: now })
    .where(eq(duplicatePairs.id, p.id));
  // Other pairs with the merged lead now point at nothing: a fresh scan re-pairs the survivor.
  await tx
    .update(duplicatePairs)
    .set({ status: "gone" })
    .where(
      and(
        eq(duplicatePairs.status, "open"),
        or(eq(duplicatePairs.leadA, gone), eq(duplicatePairs.leadB, gone)),
      ),
    );
  await scanDuplicates(tx, ctx.tenantId, now);
  await record(tx, actor, {
    action: "duplicate.merge",
    entityType: "duplicate_pair",
    entityId: p.id,
    after: { reason: p.reason, keptLeadId: input.keepLeadId, mergedLeadId: gone },
  });
  return { keptLeadId: input.keepLeadId };
}

export async function dismissPair(
  tx: Tx,
  ctx: TenantContext,
  actor: AuditActor,
  pairId: string,
  now = new Date(),
) {
  const p = await openPair(tx, ctx, pairId);
  await tx
    .update(duplicatePairs)
    .set({ status: "dismissed", decidedBy: ctx.userId, decidedAt: now })
    .where(eq(duplicatePairs.id, p.id));
  await record(tx, actor, {
    action: "duplicate.dismiss",
    entityType: "duplicate_pair",
    entityId: p.id,
    after: { reason: p.reason, leadA: p.leadA, leadB: p.leadB },
  });
  return { id: p.id };
}
