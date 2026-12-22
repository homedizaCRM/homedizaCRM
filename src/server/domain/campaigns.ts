import "server-only";
import { randomBytes } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptOptional } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  adSpends,
  campaignRecipients,
  campaigns,
  consents,
  contacts,
  leads,
  messages,
  messageTemplates,
  pipelineStages,
  tenants,
  users,
} from "@/server/db/schema";
import { env } from "@/server/env";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, canEditCampaign, type PolicySubject } from "@/server/policy";
import { addActivity, F, leadVisible } from "./leads";
import { queueMessageForLead } from "./followups";
import { safeEqual, tokenTenant } from "./inbound";
import {
  audienceSchema,
  CAMPAIGN_CHANNELS,
  fillEmail,
  MAX_RECIPIENTS,
  monthKey,
  monthsBetween,
  RECIPIENT_KEEP_MONTHS,
  RESULT_WINDOW_DAYS,
  SCHEDULE_HOUR_IST,
  type Audience,
  type CampaignChannel,
  type SkipReason,
} from "@/lib/campaigns";
import { istDateKey, parseINR } from "@/lib/format";
import { normalizePhone } from "@/lib/phone";
import { monthStart, nextMonthStart } from "@/lib/targets";
import { LEAD_SOURCES, type LeadSource } from "@/lib/lead-options";
import { uuidv7 } from "@/lib/uuid";
import { freeText, noAadhaar } from "@/lib/validation";

// ---- Audience -------------------------------------------------------------------------------------

/** Midnight IST of a "YYYY-MM-DD" day. */
const istMidnight = (day: string) => new Date(`${day}T00:00:00+05:30`);

/**
 * The leads a campaign's filters pick, always inside the sender's lead scope. Erased contacts and
 * deleted or merged leads never match.
 */
export function audienceWhere(ctx: PolicySubject, a: Audience, now = new Date()): SQL {
  const conds: (SQL | undefined)[] = [leadVisible(ctx), isNull(contacts.anonymizedAt)];
  if (a.view !== "all") conds.push(eq(pipelineStages.category, a.view));
  if (a.stageIds.length) conds.push(inArray(leads.stageId, a.stageIds));
  if (a.sources.length) conds.push(inArray(leads.source, a.sources));
  if (a.purposes.length) conds.push(inArray(leads.purpose, a.purposes));
  if (a.ownerIds.length) conds.push(inArray(leads.ownerId, a.ownerIds));
  if (a.bhk.length)
    conds.push(
      sql`${leads.bhk} && ARRAY[${sql.join(
        a.bhk.map((n) => sql`${n}`),
        sql`, `,
      )}]::integer[]`,
    );
  if (a.tags.length)
    conds.push(
      sql`${leads.tags} && ARRAY[${sql.join(
        a.tags.map((t) => sql`${t}`),
        sql`, `,
      )}]::text[]`,
    );
  if (a.localities.length)
    conds.push(
      sql`EXISTS (SELECT 1 FROM unnest(${leads.localities}) loc WHERE lower(loc) IN (${sql.join(
        a.localities.map((l) => sql`${l.toLowerCase()}`),
        sql`, `,
      )}))`,
    );
  if (a.createdFrom) conds.push(gte(leads.createdAt, istMidnight(a.createdFrom)));
  if (a.createdTo)
    conds.push(lt(leads.createdAt, new Date(istMidnight(a.createdTo).getTime() + 86_400_000)));
  if (a.idleDays)
    conds.push(lt(leads.lastActivityAt, new Date(now.getTime() - a.idleDays * 86_400_000)));
  return and(...conds)!;
}

const hasConsent = (purpose: "marketing" | "whatsapp", contactId: SQL | typeof contacts.id) =>
  sql`EXISTS (SELECT 1 FROM consents c WHERE c.contact_id = ${contactId} AND c.purpose = ${purpose} AND c.withdrawn_at IS NULL)`;

/** Whether a person can get this channel's campaign: marketing consent and a way to reach them. */
function reachable(channel: CampaignChannel): SQL {
  return channel === "whatsapp"
    ? sql`(${hasConsent("marketing", contacts.id)} AND ${hasConsent("whatsapp", contacts.id)} AND ${contacts.phoneEnc} IS NOT NULL)`
    : sql`(${hasConsent("marketing", contacts.id)} AND ${contacts.emailEnc} IS NOT NULL)`;
}

export const previewInput = z.object({
  channel: z.enum(CAMPAIGN_CHANNELS),
  audience: audienceSchema,
});

/** How many people the filters pick, how many can get the message, and why the rest can't. */
export async function previewAudience(
  tx: Tx,
  ctx: PolicySubject,
  input: z.output<typeof previewInput>,
) {
  const where = audienceWhere(ctx, input.audience);
  const contactOk =
    input.channel === "whatsapp"
      ? sql`${contacts.phoneEnc} IS NOT NULL`
      : sql`${contacts.emailEnc} IS NOT NULL`;
  const [r] = await tx
    .select({
      people: sql<number>`count(DISTINCT ${contacts.id})`.mapWith(Number),
      reachable:
        sql<number>`count(DISTINCT ${contacts.id}) FILTER (WHERE ${reachable(input.channel)})`.mapWith(
          Number,
        ),
      noContact:
        sql<number>`count(DISTINCT ${contacts.id}) FILTER (WHERE NOT ${contactOk})`.mapWith(Number),
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(where);
  const sample = await tx
    .selectDistinct({ name: contacts.name })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(and(where, reachable(input.channel)))
    .orderBy(asc(contacts.name))
    .limit(6);
  const people = r?.people ?? 0;
  const ok = r?.reachable ?? 0;
  const noContact = r?.noContact ?? 0;
  return {
    people,
    reachable: ok,
    noContact,
    noConsent: Math.max(0, people - ok - noContact),
    sample: sample.map((s) => s.name),
    tooMany: people > MAX_RECIPIENTS,
  };
}

// ---- Campaigns: save, send, cancel ----------------------------------------------------------------

export const campaignInput = z.object({
  campaignId: z.uuid().nullable().default(null),
  name: z.string().trim().min(2, "Give it a name.").max(80).pipe(noAadhaar),
  channel: z.enum(CAMPAIGN_CHANNELS),
  audience: audienceSchema,
  templateId: z.uuid().nullable().default(null),
  templateCustom: z.array(freeText(200)).max(5).default([]),
  emailSubject: freeText(150).nullable().default(null),
  emailBody: freeText(4000).nullable().default(null),
});

const campaignAudit = (c: typeof campaigns.$inferSelect) => ({
  name: c.name,
  channel: c.channel,
  status: c.status,
  audience: c.audience,
  templateId: c.templateId,
  subject: c.emailSubject,
  bodyLength: c.emailBody?.length ?? 0,
  sendOn: c.sendOn,
});

async function editableCampaign(tx: Tx, ctx: PolicySubject, id: string) {
  const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, id));
  if (!c || !canEditCampaign(ctx, c.createdBy)) throw new NotFoundError();
  return c;
}

export async function saveCampaign(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  input: z.output<typeof campaignInput>,
) {
  const values = {
    name: input.name,
    channel: input.channel,
    audience: input.audience,
    templateId: input.channel === "whatsapp" ? input.templateId : null,
    templateCustom: input.channel === "whatsapp" ? input.templateCustom : [],
    emailSubject: input.channel === "email" ? input.emailSubject || null : null,
    emailBody: input.channel === "email" ? input.emailBody || null : null,
  };
  if (input.campaignId) {
    const before = await editableCampaign(tx, ctx, input.campaignId);
    if (before.status !== "draft")
      throw new ValidationError("Only a draft can be changed. Cancel it first.");
    const [after] = await tx
      .update(campaigns)
      .set(values)
      .where(eq(campaigns.id, before.id))
      .returning();
    await record(tx, actor, {
      action: "campaign.update",
      entityType: "campaign",
      entityId: before.id,
      before: campaignAudit(before),
      after: campaignAudit(after!),
    });
    return { id: before.id };
  }
  const id = uuidv7();
  const [row] = await tx
    .insert(campaigns)
    .values({ id, tenantId: ctx.tenantId, createdBy: ctx.userId, ...values })
    .returning();
  await record(tx, actor, {
    action: "campaign.create",
    entityType: "campaign",
    entityId: id,
    after: campaignAudit(row!),
  });
  return { id };
}

export async function deleteCampaign(
  tx: Tx,
  ctx: PolicySubject,
  actor: AuditActor,
  campaignId: string,
) {
  const c = await editableCampaign(tx, ctx, campaignId);
  if (c.status !== "draft") throw new ValidationError("Only a draft can be deleted.");
  await tx.delete(campaigns).where(eq(campaigns.id, c.id));
  await record(tx, actor, {
    action: "campaign.delete",
    entityType: "campaign",
    entityId: c.id,
    before: campaignAudit(c),
  });
  return { id: c.id };
}

/** Checks the message itself before anything goes out. */
async function assertReady(tx: Tx, c: typeof campaigns.$inferSelect) {
  if (c.channel === "whatsapp") {
    const [tpl] = c.templateId
      ? await tx
          .select()
          .from(messageTemplates)
          .where(and(eq(messageTemplates.id, c.templateId), eq(messageTemplates.active, true)))
      : [];
    if (!tpl) throw new ValidationError("Pick a WhatsApp template.");
    if (tpl.category !== "marketing")
      throw new ValidationError(
        "WhatsApp allows offers and news only in a marketing template. Pick one marked Marketing.",
      );
    return;
  }
  if (!c.emailSubject || c.emailSubject.length < 3) throw new ValidationError("Write a subject.");
  if (!c.emailBody || c.emailBody.length < 10) throw new ValidationError("Write the email.");
}

export const sendInput = z.object({
  campaignId: z.uuid(),
  /** null = now; otherwise the day (IST) it goes out at 10 am. */
  sendOn: z.iso.date().nullable().default(null),
});

/**
 * Send now or schedule. The list of people is fixed here, under the sender's lead scope, one row per
 * person (their most recently active lead). Consent is checked again for each person as it goes out.
 */
export async function sendCampaign(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  input: z.output<typeof sendInput>,
  now = new Date(),
) {
  const c = await editableCampaign(tx, ctx, input.campaignId);
  if (c.status !== "draft") throw new ValidationError("This campaign has already gone out.");
  await assertReady(tx, c);
  if (input.sendOn) {
    const today = istDateKey(now);
    const lastSlot = istMidnight(input.sendOn).getTime() + SCHEDULE_HOUR_IST * 3_600_000;
    if (input.sendOn < today || lastSlot <= now.getTime())
      throw new ValidationError("Pick a day that hasn't passed its 10 am send time.");
  }
  const picked = await tx
    .selectDistinctOn([contacts.id], { contactId: contacts.id, leadId: leads.id })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(audienceWhere(ctx, c.audience, now))
    .orderBy(asc(contacts.id), desc(leads.lastActivityAt))
    .limit(MAX_RECIPIENTS + 1);
  if (!picked.length) throw new ValidationError("These filters pick no one.");
  if (picked.length > MAX_RECIPIENTS)
    throw new ValidationError(
      `This picks more than ${MAX_RECIPIENTS.toLocaleString("en-IN")} people. Narrow it down.`,
    );
  for (let i = 0; i < picked.length; i += 500)
    await tx.insert(campaignRecipients).values(
      picked.slice(i, i + 500).map((p) => ({
        id: uuidv7(),
        tenantId: ctx.tenantId,
        campaignId: c.id,
        leadId: p.leadId,
        contactId: p.contactId,
      })),
    );
  const [after] = await tx
    .update(campaigns)
    .set(
      input.sendOn
        ? { status: "scheduled", sendOn: input.sendOn, sentBy: ctx.userId }
        : { status: "sending", startedAt: now, sentBy: ctx.userId },
    )
    .where(eq(campaigns.id, c.id))
    .returning();
  await record(tx, actor, {
    action: input.sendOn ? "campaign.schedule" : "campaign.send",
    entityType: "campaign",
    entityId: c.id,
    before: { status: c.status },
    after: { ...campaignAudit(after!), people: picked.length },
  });
  return { id: c.id, people: picked.length, now: !input.sendOn };
}

export async function cancelCampaign(
  tx: Tx,
  ctx: PolicySubject,
  actor: AuditActor,
  campaignId: string,
) {
  const c = await editableCampaign(tx, ctx, campaignId);
  if (c.status !== "scheduled" && c.status !== "sending")
    throw new ValidationError("Only a scheduled or sending campaign can be stopped.");
  // Not sent yet: those people come off the list.
  const dropped = await tx
    .delete(campaignRecipients)
    .where(and(eq(campaignRecipients.campaignId, c.id), eq(campaignRecipients.status, "queued")))
    .returning({ id: campaignRecipients.id });
  await tx
    .update(campaigns)
    .set({ status: "cancelled", finishedAt: new Date() })
    .where(eq(campaigns.id, c.id));
  await record(tx, actor, {
    action: "campaign.cancel",
    entityType: "campaign",
    entityId: c.id,
    before: { status: c.status },
    after: { status: "cancelled", notSent: dropped.length },
  });
  return { id: c.id, notSent: dropped.length };
}

// ---- Sending ---------------------------------------------------------------------------------------

const BATCH = 25;

export const unsubUrl = (appUrl: string, token: string) =>
  new URL(`/u/${token}`, appUrl).toString();
const unsubHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `unsub:${token}`);

type EmailOut = { recipientId: string; to: string; subject: string; text: string };

/** Deliveries. Tests pass their own; the default sends WhatsApp now (and queues a retry) and emails. */
export type CampaignDelivery = {
  whatsapp: (tenantId: string, messageIds: string[]) => Promise<void>;
  email: (e: EmailOut) => Promise<void>;
};

async function defaultDelivery(): Promise<CampaignDelivery> {
  const { runMessage, enqueueMessage } = await import("@/server/jobs/messages");
  const { sendEmail } = await import("@/server/notify");
  return {
    whatsapp: async (tenantId, ids) => {
      for (const id of ids) {
        await enqueueMessage(tenantId, id);
        await runMessage(tenantId, id).catch((e: unknown) =>
          console.error("[campaigns] send failed", e instanceof Error ? e.name : "unknown"),
        );
      }
    },
    email: (e) => sendEmail({ to: e.to, subject: e.subject, text: e.text }),
  };
}

/** One batch: claim queued people (no two runners get the same ones), check each, prepare. */
async function claimBatch(tenantId: string, campaignId: string) {
  return withTenant({ tenantId }, async (tx) => {
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId));
    if (!c || c.status !== "sending" || !c.sentBy) return null;
    const rows = await tx
      .select({ id: campaignRecipients.id, leadId: campaignRecipients.leadId })
      .from(campaignRecipients)
      .where(and(eq(campaignRecipients.campaignId, c.id), eq(campaignRecipients.status, "queued")))
      .orderBy(asc(campaignRecipients.id))
      .limit(BATCH)
      .for("update", { skipLocked: true });
    if (!rows.length) {
      const [left] = await tx
        .select({ n: count() })
        .from(campaignRecipients)
        .where(
          and(eq(campaignRecipients.campaignId, c.id), eq(campaignRecipients.status, "queued")),
        );
      if ((left?.n ?? 0) === 0) {
        await tx
          .update(campaigns)
          .set({ status: "sent", finishedAt: new Date() })
          .where(and(eq(campaigns.id, c.id), eq(campaigns.status, "sending")));
        await record(
          tx,
          { tenantId, userId: null, kind: "system" },
          {
            action: "campaign.sent",
            entityType: "campaign",
            entityId: c.id,
            before: { status: "sending" },
            after: { status: "sent" },
          },
        );
      }
      return { done: true as const, messageIds: [], emails: [] };
    }
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    const actor: AuditActor = { tenantId, userId: c.sentBy, kind: "system" };
    const messageIds: string[] = [];
    const emails: EmailOut[] = [];
    for (const r of rows) {
      const skip = async (reason: SkipReason) =>
        tx
          .update(campaignRecipients)
          .set({ status: "skipped", skipReason: reason })
          .where(eq(campaignRecipients.id, r.id));
      const [lead] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, r.leadId), isNull(leads.deletedAt)));
      const [contact] = lead
        ? await tx.select().from(contacts).where(eq(contacts.id, lead.contactId))
        : [];
      if (!lead || !contact || contact.anonymizedAt) {
        await skip("gone");
        continue;
      }
      const [ok] = await tx
        .select({
          marketing: hasConsent("marketing", sql`${contact.id}::uuid`),
          whatsapp: hasConsent("whatsapp", sql`${contact.id}::uuid`),
        })
        .from(sql`(SELECT 1) one`);
      const consented = !!ok?.marketing && (c.channel === "email" || !!ok?.whatsapp);
      if (!consented) {
        await skip("no_consent");
        continue;
      }
      if (c.channel === "whatsapp") {
        if (!contact.phoneEnc) {
          await skip("no_phone");
          continue;
        }
        try {
          const m = await queueMessageForLead(
            tx,
            tenantId,
            actor,
            lead,
            c.sentBy,
            { templateId: c.templateId!, custom: c.templateCustom },
            null,
            { automated: true, campaign: { id: c.id, name: c.name } },
          );
          messageIds.push(m.id);
          await tx
            .update(campaignRecipients)
            .set({ status: "sent", messageId: m.id, sentAt: new Date() })
            .where(eq(campaignRecipients.id, r.id));
        } catch (e) {
          if (!(e instanceof ValidationError)) throw e;
          await skip("error");
        }
        continue;
      }
      const to = await decryptOptional(tx, tenantId, F.email, contact.emailEnc);
      if (!to) {
        await skip("no_email");
        continue;
      }
      const [agent] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, lead.ownerId ?? c.sentBy));
      const fill = { name: contact.name, agentName: agent?.name ?? "", firmName: firm?.name ?? "" };
      const token = `${tenantId}.${randomBytes(24).toString("base64url")}`;
      emails.push({
        recipientId: r.id,
        to,
        subject: fillEmail(c.emailSubject ?? "", fill).slice(0, 200),
        text: `${fillEmail(c.emailBody ?? "", fill)}\n\n--\nYou get this because you enquired with ${fill.firmName}. To stop these emails: ${unsubUrl(env().APP_URL, token)}`,
      });
      await tx
        .update(campaignRecipients)
        .set({ status: "sent", sentAt: new Date(), unsubHash: unsubHash(tenantId, token) })
        .where(eq(campaignRecipients.id, r.id));
      await addActivity(
        tx,
        tenantId,
        lead.id,
        c.sentBy,
        "campaign",
        { campaign: c.name, channel: "email", automated: true },
        false,
        false,
      );
    }
    return { done: false as const, messageIds, emails };
  });
}

/**
 * Work through a sending campaign in batches until it is done or the time budget runs out (the
 * worker or the next run carries on). Each person is claimed and marked before anything goes out,
 * so nobody gets the same campaign twice.
 */
export async function runCampaign(
  tenantId: string,
  campaignId: string,
  opts: { budgetMs?: number; delivery?: CampaignDelivery } = {},
) {
  const deadline = Date.now() + (opts.budgetMs ?? 200_000);
  const delivery = opts.delivery ?? (await defaultDelivery());
  let sent = 0;
  while (Date.now() < deadline) {
    const b = await claimBatch(tenantId, campaignId);
    if (!b || b.done) break;
    if (b.messageIds.length) await delivery.whatsapp(tenantId, b.messageIds);
    for (const e of b.emails) {
      try {
        await delivery.email(e);
      } catch (err) {
        console.error("[campaigns] email failed", err instanceof Error ? err.name : "unknown");
        await withTenant({ tenantId }, (tx) =>
          tx
            .update(campaignRecipients)
            .set({ status: "failed" })
            .where(eq(campaignRecipients.id, e.recipientId)),
        );
      }
    }
    sent += b.messageIds.length + b.emails.length;
  }
  return { sent };
}

/** Scheduled campaigns whose day and hour have come, plus any still sending (resume). */
export async function runDueCampaigns(
  tenantId: string,
  now = new Date(),
  opts: { budgetMs?: number; delivery?: CampaignDelivery } = {},
) {
  const today = istDateKey(now);
  const pastHour = now.getTime() >= istMidnight(today).getTime() + SCHEDULE_HOUR_IST * 3_600_000;
  const ids = await withTenant({ tenantId }, async (tx) => {
    const due = await tx
      .update(campaigns)
      .set({ status: "sending", startedAt: now })
      .where(
        and(
          eq(campaigns.status, "scheduled"),
          pastHour ? lte(campaigns.sendOn, today) : lt(campaigns.sendOn, today),
        ),
      )
      .returning({ id: campaigns.id });
    const sending = await tx
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(eq(campaigns.status, "sending"));
    return [...new Set([...due.map((d) => d.id), ...sending.map((s) => s.id)])];
  });
  let sent = 0;
  for (const id of ids) sent += (await runCampaign(tenantId, id, opts)).sent;
  return { campaigns: ids.length, sent };
}

// ---- Opting out -------------------------------------------------------------------------------------

/** Withdraw every live marketing consent of these contacts (servicing messages carry on). */
async function withdrawMarketing(
  tx: Tx,
  actor: AuditActor,
  contactIds: string[],
  via: "email_link" | "whatsapp_stop",
) {
  if (!contactIds.length) return 0;
  const rows = await tx
    .update(consents)
    .set({ withdrawnAt: new Date() })
    .where(
      and(
        inArray(consents.contactId, contactIds),
        eq(consents.purpose, "marketing"),
        isNull(consents.withdrawnAt),
      ),
    )
    .returning({ contactId: consents.contactId });
  for (const id of new Set(rows.map((r) => r.contactId)))
    await record(tx, actor, {
      action: "consent.withdraw",
      entityType: "contact",
      entityId: id,
      before: { purpose: "marketing", withdrawnAt: null },
      after: { purpose: "marketing", withdrawn: true, via },
    });
  return rows.length;
}

const unsubToken = z.string().min(40).max(120);

async function findUnsub(tx: Tx, tenantId: string, token: string) {
  const h = unsubHash(tenantId, token);
  const [r] = await tx
    .select({
      contactId: campaignRecipients.contactId,
      hash: campaignRecipients.unsubHash,
      anonymizedAt: contacts.anonymizedAt,
    })
    .from(campaignRecipients)
    .innerJoin(contacts, eq(contacts.id, campaignRecipients.contactId))
    .where(eq(campaignRecipients.unsubHash, h))
    .limit(1);
  return r && r.hash && safeEqual(r.hash, h) && !r.anonymizedAt ? r : null;
}

/** The public page behind an email's "stop these emails" link. Shows the firm's name only. */
export async function openUnsubscribe(token: string) {
  const parsed = unsubToken.safeParse(token);
  const tenantId = parsed.success ? tokenTenant(token) : null;
  if (!tenantId) return { state: "gone" as const };
  return withTenant({ tenantId }, async (tx) => {
    const r = await findUnsub(tx, tenantId, token);
    if (!r) return { state: "gone" as const };
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    const [live] = await tx
      .select({ id: consents.id })
      .from(consents)
      .where(
        and(
          eq(consents.contactId, r.contactId),
          eq(consents.purpose, "marketing"),
          isNull(consents.withdrawnAt),
        ),
      )
      .limit(1);
    return { state: live ? ("open" as const) : ("done" as const), firmName: firm?.name ?? "" };
  });
}

export async function confirmUnsubscribe(
  token: string,
  meta: { ip?: string | null; userAgent?: string | null; requestId?: string | null },
) {
  const tenantId = unsubToken.safeParse(token).success ? tokenTenant(token) : null;
  if (!tenantId) return { ok: false as const };
  return withTenant({ tenantId }, async (tx) => {
    const r = await findUnsub(tx, tenantId, token);
    if (!r) return { ok: false as const };
    await withdrawMarketing(
      tx,
      { tenantId, userId: null, kind: "system", ...meta },
      [r.contactId],
      "email_link",
    );
    return { ok: true as const };
  });
}

/** Words that stop marketing when a buyer replies with them on WhatsApp. */
export const STOP_WORDS = new Set(["STOP", "UNSUBSCRIBE", "STOP PROMOTIONS", "STOP ALL"]);

/**
 * A buyer replied STOP on WhatsApp: withdraw marketing consent for every contact with that number
 * (main or other number). The tenant comes from the verified webhook only.
 */
export async function applyWhatsappStops(tenantId: string, fromNumbers: string[]) {
  const hashes = [
    ...new Set(
      fromNumbers
        .map((n) => normalizePhone(n.startsWith("+") ? n : `+${n}`))
        .filter((p): p is string => !!p)
        .map((p) => blindIndex(tenantId, "phone", p)),
    ),
  ];
  if (!hashes.length) return 0;
  return withTenant({ tenantId }, async (tx) => {
    const people = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(or(inArray(contacts.phoneHash, hashes), inArray(contacts.altPhoneHash, hashes)));
    return withdrawMarketing(
      tx,
      { tenantId, userId: null, kind: "webhook" },
      people.map((p) => p.id),
      "whatsapp_stop",
    );
  });
}

// ---- Reading --------------------------------------------------------------------------------------

/** Counts per campaign: people, sent, skipped, failed; WhatsApp delivered and read. */
async function countsFor(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, Counts>();
  const rows = await tx
    .select({
      id: campaignRecipients.campaignId,
      people: count(),
      queued: sql<number>`count(*) FILTER (WHERE ${campaignRecipients.status} = 'queued')`.mapWith(
        Number,
      ),
      sent: sql<number>`count(*) FILTER (WHERE ${campaignRecipients.status} = 'sent')`.mapWith(
        Number,
      ),
      skipped:
        sql<number>`count(*) FILTER (WHERE ${campaignRecipients.status} = 'skipped')`.mapWith(
          Number,
        ),
      failed:
        sql<number>`count(*) FILTER (WHERE ${campaignRecipients.status} = 'failed' OR ${messages.status} = 'failed')`.mapWith(
          Number,
        ),
      delivered:
        sql<number>`count(*) FILTER (WHERE ${messages.status} IN ('delivered', 'read'))`.mapWith(
          Number,
        ),
      read: sql<number>`count(*) FILTER (WHERE ${messages.status} = 'read')`.mapWith(Number),
    })
    .from(campaignRecipients)
    .leftJoin(messages, eq(messages.id, campaignRecipients.messageId))
    .where(inArray(campaignRecipients.campaignId, ids))
    .groupBy(campaignRecipients.campaignId);
  return new Map(rows.map((r) => [r.id, r]));
}
type Counts = {
  people: number;
  queued: number;
  sent: number;
  skipped: number;
  failed: number;
  delivered: number;
  read: number;
};
const NO_COUNTS: Counts = {
  people: 0,
  queued: 0,
  sent: 0,
  skipped: 0,
  failed: 0,
  delivered: 0,
  read: 0,
};

export async function campaignList(tx: Tx, ctx: PolicySubject) {
  const rows = await tx
    .select({
      id: campaigns.id,
      name: campaigns.name,
      channel: campaigns.channel,
      status: campaigns.status,
      sendOn: campaigns.sendOn,
      startedAt: campaigns.startedAt,
      createdAt: campaigns.createdAt,
      createdBy: campaigns.createdBy,
      createdByName: users.name,
    })
    .from(campaigns)
    .leftJoin(users, eq(users.id, campaigns.createdBy))
    .orderBy(desc(campaigns.createdAt))
    .limit(200);
  const counts = await countsFor(
    tx,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    ...r,
    counts: counts.get(r.id) ?? NO_COUNTS,
    canEdit: canEditCampaign(ctx, r.createdBy),
  }));
}

/**
 * One campaign: its content, counts, what happened after (site visits done and bookings within 30
 * days of sending, among the people it reached), and the people it went to that the viewer may see.
 */
export async function campaignDetail(tx: Tx, ctx: PolicySubject, campaignId: string) {
  const [c] = await tx
    .select({
      campaign: campaigns,
      templateLabel: messageTemplates.label,
      templateBody: messageTemplates.body,
      createdByName: users.name,
    })
    .from(campaigns)
    .leftJoin(messageTemplates, eq(messageTemplates.id, campaigns.templateId))
    .leftJoin(users, eq(users.id, campaigns.createdBy))
    .where(eq(campaigns.id, campaignId));
  if (!c) throw new NotFoundError();
  const counts = (await countsFor(tx, [c.campaign.id])).get(c.campaign.id) ?? NO_COUNTS;
  const start = c.campaign.startedAt;
  const end = start ? new Date(start.getTime() + RESULT_WINDOW_DAYS * 86_400_000) : null;
  const [results] =
    start && end
      ? await tx
          .select({
            visits:
              sql<number>`count(DISTINCT ${campaignRecipients.leadId}) FILTER (WHERE EXISTS (SELECT 1 FROM site_visits v WHERE v.lead_id = ${campaignRecipients.leadId} AND v.status = 'done' AND v.scheduled_at >= ${start} AND v.scheduled_at < ${end}))`.mapWith(
                Number,
              ),
            bookings:
              sql<number>`count(DISTINCT ${campaignRecipients.leadId}) FILTER (WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.lead_id = ${campaignRecipients.leadId} AND b.stage NOT IN ('tentative', 'cancelled') AND b.booked_on >= ${istDateKey(start)} AND b.booked_on < ${istDateKey(end)}))`.mapWith(
                Number,
              ),
          })
          .from(campaignRecipients)
          .where(
            and(
              eq(campaignRecipients.campaignId, c.campaign.id),
              eq(campaignRecipients.status, "sent"),
            ),
          )
      : [];
  const people = await tx
    .select({
      leadId: leads.id,
      name: contacts.name,
      status: campaignRecipients.status,
      skipReason: campaignRecipients.skipReason,
      messageStatus: messages.status,
      sentAt: campaignRecipients.sentAt,
    })
    .from(campaignRecipients)
    .innerJoin(leads, eq(leads.id, campaignRecipients.leadId))
    .innerJoin(contacts, eq(contacts.id, campaignRecipients.contactId))
    .leftJoin(messages, eq(messages.id, campaignRecipients.messageId))
    .where(and(eq(campaignRecipients.campaignId, c.campaign.id), leadVisible(ctx)))
    .orderBy(asc(contacts.name))
    .limit(300);
  const { emailBody, ...rest } = c.campaign;
  return {
    campaign: { ...rest, emailBody },
    templateLabel: c.templateLabel,
    templateBody: c.templateBody,
    createdByName: c.createdByName,
    counts,
    results: { visits: results?.visits ?? 0, bookings: results?.bookings ?? 0 },
    people,
    canEdit: canEditCampaign(ctx, c.campaign.createdBy),
  };
}

/** Marketing WhatsApp templates the firm has, for the campaign editor. */
export async function marketingTemplates(tx: Tx) {
  return tx
    .select({
      id: messageTemplates.id,
      label: messageTemplates.label,
      body: messageTemplates.body,
      variables: messageTemplates.variables,
    })
    .from(messageTemplates)
    .where(and(eq(messageTemplates.active, true), eq(messageTemplates.category, "marketing")))
    .orderBy(asc(messageTemplates.label));
}

// ---- Ad spend and return ---------------------------------------------------------------------------

export const spendInput = z.object({
  month: monthKey,
  source: z.enum(LEAD_SOURCES),
  label: z.string().trim().max(60).pipe(noAadhaar).default(""),
  amount: z.string().trim().min(1, "Enter the amount.").max(20),
  note: freeText(200).nullable().default(null),
});

const spendAudit = (s: typeof adSpends.$inferSelect) => ({
  month: s.month,
  source: s.source,
  label: s.label,
  amountPaise: s.amountPaise.toString(),
});

/** Record (or change) what the firm spent on a source in a month. */
export async function setSpend(
  tx: Tx,
  ctx: PolicySubject & { tenantId: string },
  actor: AuditActor,
  input: z.output<typeof spendInput>,
) {
  const month = monthStart(input.month)!;
  const amount = parseINR(input.amount);
  if (amount === null || amount < 0n)
    throw new ValidationError("Enter the amount in rupees.", {
      amount: ["Enter the amount in rupees."],
    });
  const [before] = await tx
    .select()
    .from(adSpends)
    .where(
      and(
        eq(adSpends.month, month),
        eq(adSpends.source, input.source),
        sql`lower(${adSpends.label}) = ${input.label.toLowerCase()}`,
      ),
    );
  const [after] = before
    ? await tx
        .update(adSpends)
        .set({ amountPaise: amount, note: input.note })
        .where(eq(adSpends.id, before.id))
        .returning()
    : await tx
        .insert(adSpends)
        .values({
          id: uuidv7(),
          tenantId: ctx.tenantId,
          month,
          source: input.source,
          label: input.label,
          amountPaise: amount,
          note: input.note,
          createdBy: ctx.userId,
        })
        .returning();
  await record(tx, actor, {
    action: "adspend.set",
    entityType: "ad_spend",
    entityId: after!.id,
    before: before ? spendAudit(before) : undefined,
    after: spendAudit(after!),
  });
  return { id: after!.id };
}

export async function deleteSpend(tx: Tx, actor: AuditActor, spendId: string) {
  const [s] = await tx.select().from(adSpends).where(eq(adSpends.id, spendId));
  if (!s) throw new NotFoundError();
  await tx.delete(adSpends).where(eq(adSpends.id, s.id));
  await record(tx, actor, {
    action: "adspend.delete",
    entityType: "ad_spend",
    entityId: s.id,
    before: spendAudit(s),
  });
  return { id: s.id };
}

export const roiInput = z
  .object({ from: monthKey, to: monthKey })
  .refine((v) => v.from <= v.to && monthsBetween(v.from, v.to) <= 24, {
    message: "Pick up to 24 months, oldest first.",
  });

export type RoiLine = {
  source: LeadSource;
  label: string;
  spendPaise: bigint;
  leads: number;
  visited: number;
  booked: number;
  valuePaise: bigint;
  brokeragePaise: bigint;
};

/**
 * Ad spend against what it brought, for leads created in the months picked (a cohort): leads, how
 * many had a site visit done and a confirmed booking (whenever it happened), booking value and
 * brokerage. Lines by source, with sub-lines by ad campaign (the lead's sub-source).
 */
export async function adRoi(
  tx: Tx,
  ctx: PolicySubject,
  input: { from: string; to: string },
): Promise<{
  sources: (RoiLine & { lines: RoiLine[] })[];
  total: RoiLine;
  spends: (typeof adSpends.$inferSelect)[];
}> {
  const fromDay = monthStart(input.from)!;
  const toDay = nextMonthStart(monthStart(input.to)!);
  const labelExpr = sql<string>`lower(btrim(coalesce(${leads.subSource}, '')))`;
  const confirmed = sql`b.lead_id = ${leads.id} AND b.stage NOT IN ('tentative', 'cancelled')`;
  const cohort = await tx
    .select({
      source: leads.source,
      key: labelExpr,
      display: sql<string>`min(btrim(coalesce(${leads.subSource}, '')))`,
      leads: count(),
      visited:
        sql<number>`count(*) FILTER (WHERE EXISTS (SELECT 1 FROM site_visits v WHERE v.lead_id = ${leads.id} AND v.status = 'done'))`.mapWith(
          Number,
        ),
      booked:
        sql<number>`count(*) FILTER (WHERE EXISTS (SELECT 1 FROM bookings b WHERE ${confirmed}))`.mapWith(
          Number,
        ),
      value: sql<string>`coalesce(sum((SELECT sum(b.agreement_value_paise) FROM bookings b WHERE ${confirmed})), 0)::text`,
      brokerage: sql<string>`coalesce(sum((SELECT sum(b.commission_paise) FROM bookings b WHERE ${confirmed})), 0)::text`,
    })
    .from(leads)
    .where(
      and(
        leadVisible(ctx),
        gte(leads.createdAt, istMidnight(fromDay)),
        lt(leads.createdAt, istMidnight(toDay)),
      ),
    )
    .groupBy(leads.source, labelExpr);
  const spends = await tx
    .select()
    .from(adSpends)
    .where(and(gte(adSpends.month, fromDay), lt(adSpends.month, toDay)))
    .orderBy(desc(adSpends.month), asc(adSpends.source), asc(adSpends.label));

  const empty = (source: LeadSource, label: string): RoiLine => ({
    source,
    label,
    spendPaise: 0n,
    leads: 0,
    visited: 0,
    booked: 0,
    valuePaise: 0n,
    brokeragePaise: 0n,
  });
  const bySource = new Map<LeadSource, Map<string, RoiLine>>();
  const line = (source: LeadSource, key: string, display: string) => {
    let m = bySource.get(source);
    if (!m) bySource.set(source, (m = new Map()));
    let l = m.get(key);
    if (!l) m.set(key, (l = empty(source, display)));
    return l;
  };
  for (const r of cohort) {
    const l = line(r.source, r.key, r.display);
    l.leads += r.leads;
    l.visited += r.visited;
    l.booked += r.booked;
    l.valuePaise += BigInt(r.value);
    l.brokeragePaise += BigInt(r.brokerage);
  }
  for (const s of spends) {
    const key = s.label.trim().toLowerCase();
    const l = line(s.source, key, s.label.trim());
    l.spendPaise += s.amountPaise;
  }
  const add = (a: RoiLine, b: RoiLine) => {
    a.spendPaise += b.spendPaise;
    a.leads += b.leads;
    a.visited += b.visited;
    a.booked += b.booked;
    a.valuePaise += b.valuePaise;
    a.brokeragePaise += b.brokeragePaise;
  };
  const total = empty("other", "");
  const sources = [...bySource.entries()].map(([source, m]) => {
    const head = empty(source, "");
    for (const l of m.values()) add(head, l);
    add(total, head);
    const lines = [...m.entries()]
      .filter(([k, l]) => k !== "" && (l.spendPaise > 0n || l.leads > 0))
      .map(([, l]) => l)
      .sort((a, b) => Number(b.spendPaise - a.spendPaise) || b.leads - a.leads)
      .slice(0, 12);
    return { ...head, lines };
  });
  sources.sort((a, b) => Number(b.spendPaise - a.spendPaise) || b.leads - a.leads);
  return { sources, total, spends };
}

/** M24 retention: the list of people on campaigns that finished long ago. */
export async function pruneCampaignRecipients(tx: Tx, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - RECIPIENT_KEEP_MONTHS);
  const rows = await tx
    .delete(campaignRecipients)
    .where(
      inArray(
        campaignRecipients.campaignId,
        tx
          .select({ id: campaigns.id })
          .from(campaigns)
          .where(
            and(inArray(campaigns.status, ["sent", "cancelled"]), lt(campaigns.finishedAt, cutoff)),
          ),
      ),
    )
    .returning({ id: campaignRecipients.id });
  return rows.length;
}

/** Whether the subject may see a campaign at all (campaign.manage sees the firm's campaigns). */
export const canSeeCampaigns = (s: PolicySubject) => can(s, "campaign.manage");
