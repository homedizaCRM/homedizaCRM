import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, ilike, inArray, isNull, sql } from "drizzle-orm";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptField, decryptOptional, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  inboundLeads,
  inboundSources,
  leadProjects,
  leads,
  notes,
  pipelineStages,
  projects,
  tenantSettings,
} from "@/server/db/schema";
import { fetchMetaLead } from "@/server/inbound/meta";
import {
  parseGoogle,
  parseMetaLead,
  parseMissedCall,
  parsePortalEmail,
  parseWebForm,
  parseWebhook,
  readInboundEmail,
  type ParsedLead,
} from "@/server/inbound/parsers";
import { parseINR } from "@/lib/format";
import type { ConsentPurpose, ConsentSource, InboundChannel } from "@/lib/lead-options";
import { maskEmail, maskPhone } from "@/lib/phone";
import { slaDueAt } from "@/lib/sla";
import { uuidv7 } from "@/lib/uuid";
import {
  addActivity,
  contactFields,
  contactHashes,
  ensureDefaultPipeline,
  findDuplicateContacts,
  insertContact,
  leadAuditView,
  recordConsents,
} from "./leads";
import { emailsFor, notify, sendAll, type PendingEmail } from "./notifications";
import { membersWith, routeLead } from "./routing";

export const SOURCE_TOKEN = { table: "inbound_sources", column: "token" } as const;
export const SOURCE_APP_SECRET = { table: "inbound_sources", column: "app_secret" } as const;
export const SOURCE_PAGE_TOKEN = { table: "inbound_sources", column: "page_token" } as const;
export const INBOUND_PAYLOAD = { table: "inbound_leads", column: "payload" } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---- Tokens -----------------------------------------------------------------------------------------

/** `<tenantId>.<secret>`: the tenant comes from the prefix, the secret proves it. */
export function newSourceToken(tenantId: string) {
  return `${tenantId}.${randomBytes(18).toString("base64url")}`;
}

export function tokenTenant(token: string): string | null {
  const [tenant, secret, ...rest] = token.split(".");
  if (rest.length || !tenant || !secret || !UUID.test(tenant) || !/^[\w-]{20,40}$/.test(secret))
    return null;
  return tenant;
}

export const tokenHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `inbound:${token}`);

/** The secret part, used where a provider wants a key of its own (Google key, Meta verify token). */
export const tokenSecret = (token: string) => token.split(".")[1] ?? "";

export type ResolvedSource = typeof inboundSources.$inferSelect;

/**
 * Find an active source by its URL token. The tenant id is taken from the token and only trusted
 * once a source with that token's blind index exists inside that tenant (under RLS).
 */
export async function resolveSource(token: string): Promise<ResolvedSource | null> {
  const tenantId = tokenTenant(token);
  if (!tenantId) return null;
  return withTenant({ tenantId }, async (tx) => {
    const row = (
      await tx
        .select()
        .from(inboundSources)
        .where(
          and(
            eq(inboundSources.tokenHash, tokenHash(tenantId, token)),
            eq(inboundSources.active, true),
          ),
        )
        .limit(1)
    )[0];
    return row ?? null;
  });
}

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Meta signs the raw body with the app secret: `X-Hub-Signature-256: sha256=<hex>`. */
export async function verifyMetaSignature(
  source: ResolvedSource,
  raw: string,
  header: string | null,
) {
  if (!header?.startsWith("sha256=") || !source.appSecretEnc) return false;
  const secret = await withTenant({ tenantId: source.tenantId }, (tx) =>
    decryptField(tx, source.tenantId, SOURCE_APP_SECRET, source.appSecretEnc!),
  );
  const want = createHmac("sha256", secret).update(raw).digest("hex");
  return safeEqual(header.slice(7), want);
}

// ---- Receive --------------------------------------------------------------------------------------

export const webhookActor = (tenantId: string, requestId?: string): AuditActor => ({
  tenantId,
  userId: null,
  kind: "webhook",
  requestId: requestId ?? null,
});

/**
 * Store a raw inbound payload, encrypted, and return its id. A repeat of the same provider id is
 * not stored again (providers retry), so processing never creates the same lead twice.
 */
export async function receiveInbound(
  source: ResolvedSource,
  payload: unknown,
  externalId: string | null,
  requestId?: string,
): Promise<{ id: string; duplicate: boolean }> {
  return withTenant({ tenantId: source.tenantId }, async (tx) => {
    if (externalId) {
      const prev = await tx
        .select({ id: inboundLeads.id })
        .from(inboundLeads)
        .where(and(eq(inboundLeads.sourceId, source.id), eq(inboundLeads.externalId, externalId)))
        .limit(1);
      if (prev[0]) return { id: prev[0].id, duplicate: true };
    }
    const id = uuidv7();
    await tx.insert(inboundLeads).values({
      id,
      tenantId: source.tenantId,
      sourceId: source.id,
      channel: source.channel,
      externalId,
      payloadEnc: await encryptField(tx, source.tenantId, INBOUND_PAYLOAD, JSON.stringify(payload)),
    });
    await tx
      .update(inboundSources)
      .set({ lastReceivedAt: new Date() })
      .where(eq(inboundSources.id, source.id));
    await record(tx, webhookActor(source.tenantId, requestId), {
      action: "inbound.receive",
      entityType: "inbound_lead",
      entityId: id,
      after: { channel: source.channel, sourceId: source.id },
    });
    return { id, duplicate: false };
  });
}

// ---- Process --------------------------------------------------------------------------------------

const CONSENT_SOURCE: Record<InboundChannel, ConsentSource> = {
  web_form: "form",
  google_ads: "form",
  meta: "form",
  portal_email: "portal",
  missed_call: "call",
  webhook: "form",
};

const FALLBACK_NAME: Record<InboundChannel, string> = {
  web_form: "Website enquiry",
  google_ads: "Google Ads enquiry",
  meta: "Meta enquiry",
  portal_email: "Portal enquiry",
  missed_call: "Missed-call caller",
  webhook: "Enquiry",
};

/** "80 Lac - 1 Cr" → [80 L, 1 Cr]; "95 L" → [null, 95 L]. */
export function parseBudget(v: string | null): [bigint | null, bigint | null] {
  if (!v) return [null, null];
  const parts = v.split(/\s*(?:-|–|to)\s*/i).filter(Boolean);
  if (parts.length === 2) {
    const unit = /(cr|crore|l|lac|lakh)s?\s*$/i.exec(parts[1]!)?.[0] ?? "";
    const a = parseINR(/[a-z]/i.test(parts[0]!) ? parts[0]! : `${parts[0]}${unit}`);
    const b = parseINR(parts[1]!);
    if (a && b) return a <= b ? [a, b] : [b, a];
  }
  return [null, parseINR(v)];
}

async function parsePayload(
  tx: Tx,
  source: ResolvedSource,
  payload: Record<string, unknown>,
): Promise<ParsedLead> {
  const body = payload.body;
  const fields = (typeof body === "object" && body ? body : {}) as Record<string, unknown>;
  switch (source.channel) {
    case "web_form":
      return parseWebForm(fields).lead;
    case "google_ads":
      return parseGoogle(body).lead;
    case "portal_email":
      return parsePortalEmail(readInboundEmail(fields));
    case "missed_call":
      return parseMissedCall(fields);
    case "webhook":
      return parseWebhook(body);
    case "meta": {
      let lead = payload.lead;
      if (!lead) {
        const token = await decryptOptional(
          tx,
          source.tenantId,
          SOURCE_PAGE_TOKEN,
          source.pageTokenEnc,
        );
        if (!token) throw new InboundError("metaToken");
        lead = await fetchMetaLead(String(fields.leadgenId ?? ""), token);
      }
      return parseMetaLead(lead);
    }
  }
}

class InboundError extends Error {
  constructor(readonly key: string) {
    super(key);
  }
}

export type ProcessResult = {
  status: "created" | "re_enquiry" | "invalid" | "failed" | "test" | "skipped";
  leadId?: string | null;
};

/**
 * Turn one stored payload into a lead: parse, validate, dedupe, route, set the SLA clock, record
 * consent, notify and audit. Runs in one transaction in the tenant; safe to run twice (the row is
 * claimed first and only `received` rows are processed).
 */
export async function processInbound(tenantId: string, inboundId: string): Promise<ProcessResult> {
  const mails: PendingEmail[] = [];
  let result: ProcessResult;
  try {
    result = await withTenant({ tenantId }, async (tx) => {
      const row = (
        await tx.execute<{ id: string }>(
          sql`SELECT id FROM inbound_leads WHERE id = ${inboundId} AND status = 'received' FOR UPDATE SKIP LOCKED`,
        )
      ).rows[0];
      if (!row) return { status: "skipped" as const };
      const inbound = (
        await tx.select().from(inboundLeads).where(eq(inboundLeads.id, inboundId))
      )[0]!;
      const source = (
        await tx.select().from(inboundSources).where(eq(inboundSources.id, inbound.sourceId))
      )[0]!;
      const payload = JSON.parse(
        await decryptField(tx, tenantId, INBOUND_PAYLOAD, inbound.payloadEnc),
      ) as Record<string, unknown>;
      const done = async (
        status: ProcessResult["status"] & string,
        leadId: string | null,
        error: string | null,
      ) => {
        await tx
          .update(inboundLeads)
          .set({
            status: status === "skipped" ? "failed" : status,
            leadId,
            error,
            processedAt: new Date(),
            attempts: inbound.attempts + 1,
          })
          .where(eq(inboundLeads.id, inboundId));
        await record(tx, webhookActor(tenantId), {
          action: "inbound.process",
          entityType: "inbound_lead",
          entityId: inboundId,
          after: { status, leadId, error },
        });
      };

      let parsed: ParsedLead;
      try {
        parsed = await parsePayload(tx, source, payload);
      } catch (e) {
        const key = e instanceof InboundError ? e.key : "fetch";
        await done("failed", null, key);
        return { status: "failed" as const };
      }
      if (parsed.isTest) {
        await done("test", null, null);
        return { status: "test" as const };
      }
      if (!parsed.phone && !parsed.email) {
        await done("invalid", null, "noContact");
        return { status: "invalid" as const };
      }
      const c = contactFields.safeParse({
        name: parsed.name && parsed.name.length >= 2 ? parsed.name : FALLBACK_NAME[source.channel],
        phone: parsed.phone,
        email: parsed.email,
      });
      if (!c.success) {
        const path = String(c.error.issues[0]?.path[0] ?? "invalid");
        await done("invalid", null, ["phone", "email", "name"].includes(path) ? path : "invalid");
        return { status: "invalid" as const };
      }
      const contact = c.data;
      const [budgetMin, budgetMax] = parseBudget(parsed.budget);

      // Project: the source's own, else a name the payload mentions.
      let projectId = source.projectId;
      if (!projectId && parsed.projectHint) {
        const hint = parsed.projectHint.replace(/[%_\\]/g, "").slice(0, 60);
        if (hint.length >= 3)
          projectId =
            (
              await tx
                .select({ id: projects.id })
                .from(projects)
                .where(ilike(projects.name, `%${hint}%`))
                .limit(1)
            )[0]?.id ?? null;
      }
      const channelData = {
        channel: source.channel,
        sourceName: source.name,
        portal: parsed.portal ?? null,
      };

      // Returning buyer with an open lead: log the new enquiry on it instead of a duplicate lead.
      const dupes = await findDuplicateContacts(tx, contactHashes(tenantId, contact));
      if (dupes.length) {
        const open = (
          await tx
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
            .limit(1)
        )[0];
        if (open) {
          await addActivity(tx, tenantId, open.id, null, "re_enquiry", channelData);
          if (parsed.message)
            await tx
              .insert(notes)
              .values({
                id: uuidv7(),
                tenantId,
                leadId: open.id,
                authorId: null,
                body: parsed.message,
              });
          await notify(tx, tenantId, [open.ownerId], "re_enquiry", open.id, {
            channel: source.channel,
          });
          await record(tx, webhookActor(tenantId), {
            action: "lead.re_enquiry",
            entityType: "lead",
            entityId: open.id,
            after: { channel: source.channel, sourceId: source.id },
          });
          await done("re_enquiry", open.id, null);
          return { status: "re_enquiry" as const, leadId: open.id };
        }
      }

      const purposes: ConsentPurpose[] = ["servicing"];
      if (parsed.consent.marketing) purposes.push("marketing");
      if (parsed.consent.whatsapp) purposes.push("whatsapp");
      let contactId = dupes[0] ?? null;
      if (!contactId) {
        contactId = await insertContact(tx, tenantId, null, contact);
        await record(tx, webhookActor(tenantId), {
          action: "contact.create",
          entityType: "contact",
          entityId: contactId,
          after: {
            name: contact.name,
            phone: contact.phone ? maskPhone(contact.phone) : null,
            email: contact.email ? maskEmail(contact.email) : null,
            consent: purposes,
            consentSource: CONSENT_SOURCE[source.channel],
          },
        });
      }
      await recordConsents(
        tx,
        tenantId,
        contactId,
        null,
        { source: CONSENT_SOURCE[source.channel], purposes },
        { via: "inbound", channel: source.channel, inboundId },
      );

      const decision = await routeLead(tx, {
        channel: source.channel,
        source: source.leadSource,
        sourceId: source.id,
        projectIds: projectId ? [projectId] : [],
        localities: parsed.localities,
        contactId: dupes[0] ?? null,
      });
      const settings = (await tx.select().from(tenantSettings).limit(1))[0];
      const pipeline = await ensureDefaultPipeline(tx, tenantId);
      const stage = pipeline.stages.find((s) => s.category === "open") ?? pipeline.stages[0]!;
      const now = new Date();
      const leadId = uuidv7();
      const values = {
        id: leadId,
        tenantId,
        contactId,
        pipelineId: stage.pipelineId,
        stageId: stage.id,
        ownerId: decision.ownerId,
        createdBy: null,
        source: source.leadSource,
        subSource: parsed.subSource ?? source.subSource,
        budgetMinPaise: budgetMin,
        budgetMaxPaise: budgetMax,
        purpose: "buy" as const,
        bhk: [] as number[],
        localities: parsed.localities.slice(0, 10).map((l) => l.slice(0, 60)),
        tags: [] as string[],
        firstResponseDueAt: slaDueAt(now, settings?.firstResponseMinutes ?? 15, {
          startMinute: settings?.workdayStartMinute ?? 540,
          endMinute: settings?.workdayEndMinute ?? 1260,
        }),
      };
      await tx.insert(leads).values(values);
      if (projectId) await tx.insert(leadProjects).values({ tenantId, leadId, projectId });
      await addActivity(tx, tenantId, leadId, null, "inbound", {
        ...channelData,
        routedBy: decision.reason,
        ruleId: decision.ruleId ?? null,
      });
      if (parsed.message)
        await tx
          .insert(notes)
          .values({ id: uuidv7(), tenantId, leadId, authorId: null, body: parsed.message });
      await record(tx, webhookActor(tenantId), {
        action: "lead.create",
        entityType: "lead",
        entityId: leadId,
        after: {
          contactId,
          ...leadAuditView(values),
          projectIds: projectId ? [projectId] : [],
          channel: source.channel,
          routedBy: decision.reason,
        },
      });
      await notify(tx, tenantId, [decision.ownerId], "lead_assigned", leadId, {
        channel: source.channel,
      });
      if (decision.ownerId)
        mails.push(
          ...(await emailsFor(
            tx,
            tenantId,
            [decision.ownerId],
            "New lead assigned to you",
            (link) =>
              `A new enquiry from ${source.name} is waiting for you. Respond quickly:\n\n${link}`,
            `/leads/${leadId}`,
          )),
        );
      await done("created", leadId, null);
      return { status: "created" as const, leadId };
    });
  } catch (e) {
    console.error(
      "[inbound] processing failed",
      e instanceof Error ? e.message.slice(0, 80) : "unknown",
    );
    await withTenant({ tenantId }, (tx) =>
      tx
        .update(inboundLeads)
        .set({
          status: "failed",
          error: "internal",
          processedAt: new Date(),
          attempts: sql`${inboundLeads.attempts} + 1`,
        })
        .where(and(eq(inboundLeads.id, inboundId), eq(inboundLeads.status, "received"))),
    );
    result = { status: "failed" };
  }
  await sendAll(mails);
  return result;
}

// ---- SLA ------------------------------------------------------------------------------------------

/**
 * Flag leads whose first-response time has passed: notify the owner and everyone who can reassign
 * leads, once per lead. Runs from the worker every few minutes, the nightly cron, and lazily when
 * someone opens their notifications (throttled), so it works on hosts without a worker.
 */
export async function sweepSla(tenantId: string, now = new Date()): Promise<{ breached: number }> {
  const mails: PendingEmail[] = [];
  const breached = await withTenant({ tenantId }, async (tx) => {
    const due = await tx
      .select({ id: leads.id, ownerId: leads.ownerId, dueAt: leads.firstResponseDueAt })
      .from(leads)
      .where(
        and(
          sql`${leads.firstResponseDueAt} < ${now}`,
          isNull(leads.firstRespondedAt),
          isNull(leads.slaBreachedAt),
          isNull(leads.deletedAt),
          isNull(leads.closedAt),
        ),
      )
      .limit(200);
    if (!due.length) return 0;
    const managers = await membersWith(tx, "lead.reassign");
    await tx
      .update(leads)
      .set({ slaBreachedAt: now })
      .where(
        inArray(
          leads.id,
          due.map((d) => d.id),
        ),
      );
    for (const d of due) {
      await notify(tx, tenantId, [d.ownerId, ...managers], "sla_breach", d.id, {
        ownerId: d.ownerId,
      });
      await record(
        tx,
        { tenantId, userId: null, kind: "system" },
        {
          action: "lead.sla_breach",
          entityType: "lead",
          entityId: d.id,
          after: { ownerId: d.ownerId, dueAt: d.dueAt?.toISOString() ?? null },
        },
      );
    }
    const people = [
      ...new Set([...due.map((d) => d.ownerId), ...managers].filter((x): x is string => !!x)),
    ];
    mails.push(
      ...(await emailsFor(
        tx,
        tenantId,
        people,
        due.length === 1
          ? "A lead is waiting for a first response"
          : `${due.length} leads are waiting for a first response`,
        (link) =>
          `The first-response time has passed. Open the leads waiting for a call:\n\n${link}`,
        "/leads?view=waiting",
      )),
    );
    return due.length;
  });
  await sendAll(mails);
  return { breached };
}

const lastSweep = new Map<string, number>();
/** Lazy sweep for hosts without a worker; at most once a minute per tenant per server instance. */
export async function maybeSweepSla(tenantId: string) {
  const t = lastSweep.get(tenantId) ?? 0;
  if (Date.now() - t < 60_000) return;
  lastSweep.set(tenantId, Date.now());
  try {
    await sweepSla(tenantId);
  } catch (e) {
    console.error("[sla] sweep failed", e instanceof Error ? e.name : "unknown");
  }
}
