import "server-only";
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import {
  contacts,
  leads,
  messageTemplates,
  priceAlertRecipients,
  priceAlerts,
  projects,
  towers,
  unitPriceEvents,
  units,
  users,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, type PolicySubject } from "@/server/policy";
import { istDateKey } from "@/lib/format";
import { freeText } from "@/lib/validation";
import { uuidv7 } from "@/lib/uuid";
import {
  ALERT_QUIET_DAYS,
  HEADLINE_MAX,
  MAX_ALERT_BUYERS,
  MAX_ALERT_UNITS,
  NEWS_DAYS,
  NEWS_TODAY_DAYS,
  PRICE_ALERT_KINDS,
  type PriceAlertKind,
} from "@/lib/price-news";
import { queueMessageForLead } from "./followups";
import { effectiveStatus } from "./inventory";
import { leadVisible } from "./leads";
import { matchesForUnit } from "./matching";

/**
 * M37 price news. Units added and sale prices changed (unit form, price sheet, upload) are kept as
 * events. Inventory → Price news lists projects with news in the last 30 days; for one project an
 * agent picks what to tell (prices down, new homes, a rise coming, prices up), sees the open buyers
 * in their scope who fit those homes, and sends them a WhatsApp marketing template. Only buyers who
 * agreed to marketing and WhatsApp get it, and nobody is told about the same project twice in 14
 * days. Sends are audited; who got it is kept as ids only.
 */

type Ctx = PolicySubject & { tenantId: string; userId: string };
const DAY = 86_400_000;
const AVAILABLE = sql`${effectiveStatus} = 'available'`;

/** Marketing and WhatsApp consent, a number, and not erased: someone a price alert may reach. */
const reachable = sql<boolean>`(
  ${contacts.phoneEnc} IS NOT NULL AND ${contacts.anonymizedAt} IS NULL
  AND EXISTS (SELECT 1 FROM consents c WHERE c.contact_id = ${contacts.id} AND c.purpose = 'marketing' AND c.withdrawn_at IS NULL)
  AND EXISTS (SELECT 1 FROM consents c WHERE c.contact_id = ${contacts.id} AND c.purpose = 'whatsapp' AND c.withdrawn_at IS NULL)
)`;

// ---- News ------------------------------------------------------------------------------------------

export type ProjectNews = {
  projectId: string;
  name: string;
  locality: string;
  up: number;
  down: number;
  added: number;
  /** Average change of the prices that moved, in percent (signed, one decimal). */
  upPct: number | null;
  downPct: number | null;
  lastAt: Date;
  lastAlert: { at: Date; by: string | null; sent: number } | null;
  /** Someone already told buyers about this project since its latest news. */
  told: boolean;
};

function newsAgg(since: Date) {
  return sql`
    SELECT e.project_id,
      count(DISTINCT e.unit_id) FILTER (WHERE e.kind = 'changed' AND e.new_paise > e.old_paise)::int AS up,
      count(DISTINCT e.unit_id) FILTER (WHERE e.kind = 'changed' AND e.new_paise < e.old_paise)::int AS down,
      count(DISTINCT e.unit_id) FILTER (WHERE e.kind = 'added')::int AS added,
      round(avg((e.new_paise - e.old_paise) * 100.0 / e.old_paise) FILTER (WHERE e.kind = 'changed' AND e.new_paise > e.old_paise), 1)::float8 AS up_pct,
      round(avg((e.new_paise - e.old_paise) * 100.0 / e.old_paise) FILTER (WHERE e.kind = 'changed' AND e.new_paise < e.old_paise), 1)::float8 AS down_pct,
      max(e.created_at) AS last_at
    FROM unit_price_events e
    WHERE e.project_id IS NOT NULL AND e.created_at > ${since.toISOString()}::timestamptz
    GROUP BY e.project_id`;
}

type AggRow = {
  project_id: string;
  up: number;
  down: number;
  added: number;
  up_pct: number | null;
  down_pct: number | null;
  last_at: string | Date;
};

async function lastAlerts(tx: Tx, projectIds: string[]) {
  if (!projectIds.length) return new Map<string, ProjectNews["lastAlert"]>();
  const rows = await tx
    .selectDistinctOn([priceAlerts.projectId], {
      projectId: priceAlerts.projectId,
      at: priceAlerts.createdAt,
      by: users.name,
      sent: priceAlerts.sentCount,
    })
    .from(priceAlerts)
    .leftJoin(users, eq(users.id, priceAlerts.sentBy))
    .where(inArray(priceAlerts.projectId, projectIds))
    .orderBy(priceAlerts.projectId, desc(priceAlerts.createdAt));
  return new Map(rows.map((r) => [r.projectId, { at: r.at, by: r.by, sent: r.sent }]));
}

/** Projects with price news in the last 30 days, newest first. */
export async function priceNewsList(tx: Tx, now = new Date()): Promise<ProjectNews[]> {
  const agg = await tx.execute<AggRow>(newsAgg(new Date(now.getTime() - NEWS_DAYS * DAY)));
  const ids = agg.rows.map((r) => r.project_id);
  if (!ids.length) return [];
  const names = await tx
    .select({ id: projects.id, name: projects.name, locality: projects.locality })
    .from(projects)
    .where(and(inArray(projects.id, ids), isNull(projects.archivedAt)));
  const byId = new Map(names.map((p) => [p.id, p]));
  const alerts = await lastAlerts(tx, ids);
  const out: ProjectNews[] = [];
  for (const r of agg.rows) {
    const p = byId.get(r.project_id);
    if (!p) continue;
    const lastAt = new Date(r.last_at);
    const lastAlert = alerts.get(r.project_id) ?? null;
    out.push({
      projectId: p.id,
      name: p.name,
      locality: p.locality,
      up: r.up,
      down: r.down,
      added: r.added,
      upPct: r.up_pct,
      downPct: r.down_pct,
      lastAt,
      lastAlert,
      told: !!lastAlert && lastAlert.at >= lastAt,
    });
  }
  return out
    .filter((n) => n.up + n.down + n.added > 0)
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
}

/** For Today: projects with news in the last 7 days that nobody has told buyers about yet. */
export async function priceNewsCount(tx: Tx, ctx: PolicySubject, now = new Date()) {
  if (!can(ctx, "lead.update") || !can(ctx, "inventory.read")) return 0;
  const since = new Date(now.getTime() - NEWS_TODAY_DAYS * DAY);
  const news = (await priceNewsList(tx, now)).filter((n) => n.lastAt > since && !n.told);
  return news.length;
}

// ---- One project ----------------------------------------------------------------------------------

type NewsUnit = { id: string; label: string; oldPaise: bigint | null; newPaise: bigint | null };

/** The homes each kind of news is about (still available), latest event per unit. */
async function newsUnits(tx: Tx, projectId: string, now: Date) {
  const since = new Date(now.getTime() - NEWS_DAYS * DAY);
  const rows = await tx
    .selectDistinctOn([unitPriceEvents.unitId, unitPriceEvents.kind], {
      unitId: unitPriceEvents.unitId,
      kind: unitPriceEvents.kind,
      oldPaise: unitPriceEvents.oldPaise,
      newPaise: unitPriceEvents.newPaise,
      unitNumber: units.unitNumber,
      towerName: towers.name,
    })
    .from(unitPriceEvents)
    .innerJoin(units, eq(units.id, unitPriceEvents.unitId))
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(
      and(
        eq(unitPriceEvents.projectId, projectId),
        gt(unitPriceEvents.createdAt, since),
        AVAILABLE,
      ),
    )
    .orderBy(unitPriceEvents.unitId, unitPriceEvents.kind, desc(unitPriceEvents.createdAt));
  const label = (r: { unitNumber: string; towerName: string | null }) =>
    r.towerName ? `${r.towerName} ${r.unitNumber}` : r.unitNumber;
  const pick = (f: (r: (typeof rows)[number]) => boolean): NewsUnit[] =>
    rows
      .filter(f)
      .map((r) => ({ id: r.unitId, label: label(r), oldPaise: r.oldPaise, newPaise: r.newPaise }))
      .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
  return {
    price_down: pick((r) => r.kind === "changed" && r.newPaise! < r.oldPaise!),
    price_up: pick((r) => r.kind === "changed" && r.newPaise! > r.oldPaise!),
    new_units: pick((r) => r.kind === "added"),
  };
}

/** Homes a kind of news is about; a rise coming is about every home still available. */
async function unitsFor(tx: Tx, projectId: string, kind: PriceAlertKind, now: Date) {
  if (kind !== "rise_coming") return (await newsUnits(tx, projectId, now))[kind];
  const rows = await tx
    .select({
      id: units.id,
      unitNumber: units.unitNumber,
      towerName: towers.name,
      price: units.pricePaise,
    })
    .from(units)
    .leftJoin(towers, eq(towers.id, units.towerId))
    .where(and(eq(units.projectId, projectId), AVAILABLE, isNotNull(units.pricePaise)))
    .orderBy(units.pricePaise)
    .limit(MAX_ALERT_UNITS);
  return rows.map((r) => ({
    id: r.id,
    label: r.towerName ? `${r.towerName} ${r.unitNumber}` : r.unitNumber,
    oldPaise: null,
    newPaise: r.price,
  }));
}

export type AlertBuyer = {
  leadId: string;
  name: string;
  ownerName: string | null;
  stageName: string;
  stageTone: string;
  score: number;
  /** The best-fitting home the news is about. */
  unitLabel: string;
  canMessage: boolean;
  toldAt: Date | null;
};

/**
 * Open buyers in the caller's scope who fit the homes the news is about, best fit first. Each says
 * whether they can get WhatsApp news (consent and number) and whether they were told lately.
 */
export async function buyersFor(
  tx: Tx,
  ctx: Ctx,
  projectId: string,
  kind: PriceAlertKind,
  now = new Date(),
): Promise<AlertBuyer[]> {
  if (!can(ctx, "lead.read")) return [];
  const list = (await unitsFor(tx, projectId, kind, now)).slice(0, MAX_ALERT_UNITS);
  const best = new Map<string, Omit<AlertBuyer, "canMessage" | "toldAt">>();
  for (const u of list) {
    const { leads: found } = await matchesForUnit(tx, ctx, u.id, now);
    for (const l of found) {
      const had = best.get(l.id);
      if (had && had.score >= l.score) continue;
      best.set(l.id, {
        leadId: l.id,
        name: l.name,
        ownerName: l.ownerName,
        stageName: l.stageName,
        stageTone: l.stageTone,
        score: l.score,
        unitLabel: u.label,
      });
    }
  }
  if (!best.size) return [];
  const ids = [...best.keys()];
  const reach = await tx
    .select({ id: leads.id, ok: reachable })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(and(inArray(leads.id, ids), leadVisible(ctx)));
  const ok = new Map(reach.map((r) => [r.id, r.ok]));
  const told = await tx
    .select({
      leadId: priceAlertRecipients.leadId,
      at: sql<Date>`max(${priceAlertRecipients.createdAt})`,
    })
    .from(priceAlertRecipients)
    .where(
      and(
        inArray(priceAlertRecipients.leadId, ids),
        eq(priceAlertRecipients.projectId, projectId),
        gt(priceAlertRecipients.createdAt, new Date(now.getTime() - ALERT_QUIET_DAYS * DAY)),
      ),
    )
    .groupBy(priceAlertRecipients.leadId);
  const toldAt = new Map(told.map((t) => [t.leadId, new Date(t.at)]));
  return [...best.values()]
    .filter((b) => ok.has(b.leadId))
    .map((b) => ({ ...b, canMessage: !!ok.get(b.leadId), toldAt: toldAt.get(b.leadId) ?? null }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 100);
}

/** One project's news: what changed, the kinds it can tell, and its recent alerts. */
export async function projectNews(tx: Tx, projectId: string, now = new Date()) {
  const [p] = await tx
    .select({ id: projects.id, name: projects.name, locality: projects.locality })
    .from(projects)
    .where(and(eq(projects.id, projectId), isNull(projects.archivedAt)));
  if (!p) throw new NotFoundError();
  const u = await newsUnits(tx, projectId, now);
  const kinds = PRICE_ALERT_KINDS.filter((k) => k === "rise_coming" || u[k].length > 0);
  const history = await tx
    .select({
      id: priceAlerts.id,
      kind: priceAlerts.kind,
      headline: priceAlerts.headline,
      sent: priceAlerts.sentCount,
      skipped: priceAlerts.skippedCount,
      at: priceAlerts.createdAt,
      by: users.name,
    })
    .from(priceAlerts)
    .leftJoin(users, eq(users.id, priceAlerts.sentBy))
    .where(eq(priceAlerts.projectId, projectId))
    .orderBy(desc(priceAlerts.createdAt))
    .limit(10);
  return { project: p, units: u, kinds, history };
}

// ---- Send ------------------------------------------------------------------------------------------

export const sendAlertInput = z
  .object({
    projectId: z.uuid(),
    kind: z.enum(PRICE_ALERT_KINDS),
    headline: freeText(HEADLINE_MAX).pipe(z.string().min(1, "Write the news in a line.")),
    effectiveOn: z.iso.date().nullable().default(null),
    templateId: z.uuid(),
    leadIds: z
      .array(z.uuid())
      .min(1, "Pick at least one buyer.")
      .max(MAX_ALERT_BUYERS, `Up to ${MAX_ALERT_BUYERS} buyers at a time.`),
  })
  .superRefine((v, c) => {
    if (v.kind === "rise_coming" && !v.effectiveOn)
      c.addIssue({ code: "custom", path: ["effectiveOn"], message: "Pick the day prices go up." });
  });

/**
 * Tell picked buyers the news. Each must still be one of the buyers this news fits (in scope, open),
 * reachable and not told about this project in the last 14 days; the rest are skipped.
 */
export async function sendPriceAlert(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof sendAlertInput>,
  now = new Date(),
) {
  await projectNews(tx, input.projectId, now);
  if (input.kind === "rise_coming" && input.effectiveOn! < istDateKey(now))
    throw new ValidationError("Pick a day from today on.", {
      effectiveOn: ["Pick a day from today on."],
    });
  const [tpl] = await tx
    .select({ id: messageTemplates.id })
    .from(messageTemplates)
    .where(
      and(
        eq(messageTemplates.id, input.templateId),
        eq(messageTemplates.active, true),
        eq(messageTemplates.category, "marketing"),
      ),
    );
  if (!tpl)
    throw new ValidationError("Pick a marketing template.", {
      templateId: ["Pick a marketing template."],
    });

  const buyers = new Map(
    (await buyersFor(tx, ctx, input.projectId, input.kind, now)).map((b) => [b.leadId, b]),
  );
  const picked = [...new Set(input.leadIds)];
  const ok = picked.filter((id) => {
    const b = buyers.get(id);
    return b && b.canMessage && !b.toldAt;
  });
  const alertId = uuidv7();
  await tx.insert(priceAlerts).values({
    id: alertId,
    tenantId: ctx.tenantId,
    projectId: input.projectId,
    kind: input.kind,
    headline: input.headline,
    effectiveOn: input.kind === "rise_coming" ? input.effectiveOn : null,
    templateId: tpl.id,
    sentBy: ctx.userId,
  });
  const rows = ok.length
    ? await tx
        .select()
        .from(leads)
        .where(and(inArray(leads.id, ok), isNull(leads.deletedAt), isNull(leads.closedAt)))
    : [];
  const messageIds: string[] = [];
  for (const lead of rows) {
    try {
      const m = await queueMessageForLead(
        tx,
        ctx.tenantId,
        actor,
        lead,
        ctx.userId,
        { templateId: tpl.id, custom: [] },
        null,
        { priceAlert: { id: alertId, projectId: input.projectId, headline: input.headline } },
      );
      messageIds.push(m.id);
      await tx.insert(priceAlertRecipients).values({
        id: uuidv7(),
        tenantId: ctx.tenantId,
        alertId,
        leadId: lead.id,
        projectId: input.projectId,
        messageId: m.id,
      });
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
    }
  }
  if (!messageIds.length)
    throw new ValidationError(
      "None of these buyers can get this now: they need WhatsApp and marketing consent, and weren't told about this project in the last 14 days.",
    );
  const sent = messageIds.length;
  const skipped = picked.length - sent;
  await tx
    .update(priceAlerts)
    .set({ sentCount: sent, skippedCount: skipped })
    .where(eq(priceAlerts.id, alertId));
  await record(tx, actor, {
    action: "price_alert.send",
    entityType: "project",
    entityId: input.projectId,
    after: { alertId, kind: input.kind, templateId: tpl.id, sent, skipped },
  });
  return { alertId, sent, skipped, messageIds };
}

// ---- Unit history and retention -------------------------------------------------------------------

/** A unit's price history, newest first (for the unit sheet). */
export async function unitPriceHistory(tx: Tx, unitId: string) {
  return tx
    .select({
      kind: unitPriceEvents.kind,
      oldPaise: unitPriceEvents.oldPaise,
      newPaise: unitPriceEvents.newPaise,
      source: unitPriceEvents.source,
      at: unitPriceEvents.createdAt,
    })
    .from(unitPriceEvents)
    .where(eq(unitPriceEvents.unitId, unitId))
    .orderBy(desc(unitPriceEvents.createdAt))
    .limit(10);
}

const KEEP_MONTHS = 24;

/** Retention: alerts and who got them after two years; price events after two years too. */
export async function prunePriceNews(tx: Tx, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - KEEP_MONTHS);
  const r = await tx
    .delete(priceAlertRecipients)
    .where(lt(priceAlertRecipients.createdAt, cutoff))
    .returning({ id: priceAlertRecipients.id });
  await tx.delete(priceAlerts).where(lt(priceAlerts.createdAt, cutoff));
  await tx.delete(unitPriceEvents).where(lt(unitPriceEvents.createdAt, cutoff));
  return r.length;
}
