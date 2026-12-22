import "server-only";
import { randomInt } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptOptional, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import { contacts, leads, messages, pipelineStages, waThreads } from "@/server/db/schema";
import { fakeAllowed, type WaInbound } from "@/server/integrations/whatsapp";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/ops/errors";
import { can, canUseInbox, type PolicySubject } from "@/server/policy";
import { maskPhone, normalizePhone } from "@/lib/phone";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import { REPLY_MAX, windowOpen } from "@/lib/whatsapp-inbox";
import { STOP_WORDS } from "./campaigns";
import { hasWhatsappConsent, MESSAGE_BODY } from "./followups";
import { webhookActor } from "./inbound";
import {
  addActivity,
  contactFields,
  ensureDefaultPipeline,
  F,
  firstResponseDue,
  getVisibleLead,
  insertContact,
  leadAuditView,
  recordConsents,
} from "./leads";
import { notify } from "./notifications";
import { routeLead } from "./routing";
import { touchThreadIn, touchThreadOut } from "./wa-threads";

/** Name for a new lead when the buyer's WhatsApp profile name is missing or unusable. */
const FALLBACK_NAME = "WhatsApp enquiry";

const isStop = (text: string | null) =>
  !!text && STOP_WORDS.has(text.trim().toUpperCase().replace(/\s+/g, " "));

/** The lead a number's messages belong to: an open lead first, else the most recent one. */
async function leadForPhone(tx: Tx, hash: string) {
  const people = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        or(eq(contacts.phoneHash, hash), eq(contacts.altPhoneHash, hash)),
        isNull(contacts.anonymizedAt),
      ),
    );
  if (!people.length) return { contactId: null, lead: null };
  const [lead] = await tx
    .select({ id: leads.id, ownerId: leads.ownerId, contactId: leads.contactId })
    .from(leads)
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(
      and(
        inArray(
          leads.contactId,
          people.map((p) => p.id),
        ),
        isNull(leads.deletedAt),
      ),
    )
    .orderBy(
      sql`CASE WHEN ${pipelineStages.category} = 'open' THEN 0 ELSE 1 END`,
      desc(leads.createdAt),
    )
    .limit(1);
  return { contactId: lead?.contactId ?? people[0]!.id, lead: lead ?? null };
}

/**
 * A number the firm has never seen (or a contact with no lead): make the lead, as any inbound
 * enquiry would. Writing to the firm on WhatsApp is the buyer's consent to be answered there
 * (servicing and WhatsApp, source "whatsapp", current notice version). Routed by the firm's rules
 * with source "whatsapp"; the first-response clock starts.
 */
async function newLeadFor(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  phone: string,
  profileName: string | null,
  existingContactId: string | null,
  messageId: string,
) {
  let contactId = existingContactId;
  if (!contactId) {
    const parsed =
      contactFields.safeParse({ name: profileName ?? FALLBACK_NAME, phone }).data ??
      contactFields.parse({ name: FALLBACK_NAME, phone });
    contactId = await insertContact(tx, tenantId, null, parsed);
    await record(tx, actor, {
      action: "contact.create",
      entityType: "contact",
      entityId: contactId,
      after: {
        name: parsed.name,
        phone: maskPhone(phone),
        email: null,
        consent: ["servicing", "whatsapp"],
        consentSource: "whatsapp",
      },
    });
    await recordConsents(
      tx,
      tenantId,
      contactId,
      null,
      { source: "whatsapp", purposes: ["servicing", "whatsapp"] },
      { via: "whatsapp", messageId },
    );
  }
  const decision = await routeLead(tx, {
    channel: null,
    source: "whatsapp",
    sourceId: null,
    projectIds: [],
    localities: [],
    contactId: existingContactId,
  });
  const pipeline = await ensureDefaultPipeline(tx, tenantId);
  const stage = pipeline.stages.find((s) => s.category === "open") ?? pipeline.stages[0]!;
  const leadId = uuidv7();
  const values = {
    id: leadId,
    tenantId,
    contactId,
    pipelineId: stage.pipelineId,
    stageId: stage.id,
    ownerId: decision.ownerId,
    createdBy: null,
    source: "whatsapp" as const,
    budgetMinPaise: null,
    budgetMaxPaise: null,
    purpose: "buy" as const,
    bhk: [] as number[],
    localities: [] as string[],
    tags: [] as string[],
    firstResponseDueAt: await firstResponseDue(tx),
  };
  await tx.insert(leads).values(values);
  await addActivity(tx, tenantId, leadId, null, "inbound", {
    channel: "whatsapp",
    sourceName: "WhatsApp",
    routedBy: decision.reason,
    ruleId: decision.ruleId ?? null,
  });
  await record(tx, actor, {
    action: "lead.create",
    entityType: "lead",
    entityId: leadId,
    after: {
      contactId,
      ...leadAuditView(values),
      projectIds: [],
      channel: "whatsapp",
      routedBy: decision.reason,
    },
  });
  await notify(tx, tenantId, [decision.ownerId], "lead_assigned", leadId, { channel: "whatsapp" });
  return { id: leadId, ownerId: decision.ownerId };
}

export type ReceiveResult = { stored: number; newLeads: number; leadIds: string[] };

/**
 * Store buyer messages in the firm's inbox (inside the caller's tenant transaction). Each message
 * goes on the lead for that number, or a new lead; repeats of a provider id are skipped. The text
 * is stored encrypted; the audit holds only its kind. The owner is told once per unread run.
 */
export async function receiveInTx(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  list: WaInbound[],
): Promise<ReceiveResult> {
  const out: ReceiveResult = { stored: 0, newLeads: 0, leadIds: [] };
  for (const m of list) {
    const seen = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.providerMessageId, m.providerMessageId))
      .limit(1);
    if (seen.length) continue;
    const phone = normalizePhone(`+${m.from}`);
    if (!phone) continue;
    const id = uuidv7();
    const found = await leadForPhone(tx, blindIndex(tenantId, "phone", phone));
    let lead = found.lead;
    let isNew = false;
    if (!lead) {
      const made = await newLeadFor(tx, tenantId, actor, phone, m.profileName, found.contactId, id);
      lead = { id: made.id, ownerId: made.ownerId, contactId: found.contactId ?? "" };
      isNew = true;
      out.newLeads++;
    } else if (!isStop(m.text) && !(await hasWhatsappConsent(tx, lead.contactId))) {
      // A known buyer who writes first agrees to be answered on WhatsApp.
      await recordConsents(
        tx,
        tenantId,
        lead.contactId,
        null,
        { source: "whatsapp", purposes: ["whatsapp"] },
        { via: "whatsapp", messageId: id },
      );
    }
    await tx.insert(messages).values({
      id,
      tenantId,
      leadId: lead.id,
      templateId: null,
      templateName: null,
      direction: "in",
      kind: m.kind,
      mediaType: m.mediaType,
      bodyEnc: m.text ? await encryptField(tx, tenantId, MESSAGE_BODY, m.text) : null,
      status: "received",
      providerMessageId: m.providerMessageId,
      createdAt: m.at,
      sentAt: m.at,
    });
    const preview = m.text ?? `[${m.mediaType ?? "media"}]`;
    const { unreadBefore } = await touchThreadIn(tx, tenantId, lead.id, m.at, preview);
    await addActivity(
      tx,
      tenantId,
      lead.id,
      null,
      "whatsapp_in",
      { messageId: id, ...(m.mediaType ? { media: m.mediaType } : {}) },
      false,
    );
    if (unreadBefore === 0 && !isNew)
      await notify(tx, tenantId, [lead.ownerId], "wa_message", lead.id, { messageId: id });
    await record(tx, actor, {
      action: "message.receive",
      entityType: "message",
      entityId: id,
      after: { leadId: lead.id, kind: m.kind, mediaType: m.mediaType, newLead: isNew },
    });
    out.stored++;
    if (!out.leadIds.includes(lead.id)) out.leadIds.push(lead.id);
  }
  return out;
}

/** From the webhook: the tenant comes only from the verified hook token. */
export async function receiveWaMessages(tenantId: string, list: WaInbound[], requestId?: string) {
  if (!list.length) return { stored: 0, newLeads: 0, leadIds: [] } satisfies ReceiveResult;
  return withTenant({ tenantId }, (tx) =>
    receiveInTx(tx, tenantId, webhookActor(tenantId, requestId), list),
  );
}

// ---- Replies and chat state ------------------------------------------------------------------------

export const replyInput = z.object({
  leadId: z.uuid(),
  text: freeText(REPLY_MAX).pipe(z.string().min(1, "Type a message.")),
});

type Ctx = PolicySubject & { tenantId: string };

/**
 * A free reply. WhatsApp allows it only for 24 hours after the buyer's last message; after that
 * the agent sends an approved template. Needs a mobile number and WhatsApp consent, like any send.
 */
export async function replyInChat(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof replyInput>,
) {
  if (!canUseInbox(ctx)) throw new ForbiddenError();
  const lead = await getVisibleLead(tx, ctx, input.leadId);
  const [contact] = await tx.select().from(contacts).where(eq(contacts.id, lead.contactId));
  if (!contact?.phoneEnc || contact.anonymizedAt)
    throw new ValidationError("This lead has no mobile number.");
  if (!(await hasWhatsappConsent(tx, contact.id)))
    throw new ValidationError(
      "This buyer hasn't agreed to WhatsApp messages. Record their consent first.",
    );
  const [th] = await tx.select().from(waThreads).where(eq(waThreads.leadId, lead.id));
  if (!th || !windowOpen(th.lastInboundAt))
    throw new ValidationError(
      "More than 24 hours have passed since the buyer's last message. Send a template instead.",
    );
  const id = uuidv7();
  await tx.insert(messages).values({
    id,
    tenantId: ctx.tenantId,
    leadId: lead.id,
    templateName: null,
    direction: "out",
    kind: "text",
    bodyEnc: await encryptField(tx, ctx.tenantId, MESSAGE_BODY, input.text),
    sentBy: ctx.userId,
  });
  await touchThreadOut(tx, ctx.tenantId, lead.id, input.text, { markRead: true });
  await addActivity(tx, ctx.tenantId, lead.id, ctx.userId, "whatsapp", {
    messageId: id,
    reply: true,
  });
  await record(tx, actor, {
    action: "message.send",
    entityType: "message",
    entityId: id,
    after: { leadId: lead.id, kind: "text", chars: input.text.length },
  });
  return { id };
}

async function visibleThread(tx: Tx, ctx: Ctx, leadId: string) {
  if (!canUseInbox(ctx)) throw new ForbiddenError();
  const lead = await getVisibleLead(tx, ctx, leadId);
  const [th] = await tx.select().from(waThreads).where(eq(waThreads.leadId, lead.id));
  if (!th) throw new NotFoundError();
  return th;
}

/** Opening a chat clears its unread count (audited only when something changed). */
export async function markChatRead(tx: Tx, ctx: Ctx, actor: AuditActor, leadId: string) {
  const th = await visibleThread(tx, ctx, leadId);
  const done = await tx
    .update(waThreads)
    .set({ unread: 0, updatedAt: new Date() })
    .where(and(eq(waThreads.id, th.id), gt(waThreads.unread, 0)))
    .returning({ id: waThreads.id });
  if (done.length)
    await record(tx, actor, {
      action: "wa_thread.read",
      entityType: "wa_thread",
      entityId: th.id,
      before: { unread: th.unread },
      after: { unread: 0 },
    });
  return { read: done.length > 0 };
}

/** Done takes a chat out of the open lists until the buyer writes again; reopen brings it back. */
export async function setChatDone(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  leadId: string,
  done: boolean,
) {
  const th = await visibleThread(tx, ctx, leadId);
  if (done === !!th.doneAt) return { id: th.id };
  await tx
    .update(waThreads)
    .set(
      done
        ? { doneAt: new Date(), doneBy: ctx.userId, unread: 0, updatedAt: new Date() }
        : { doneAt: null, doneBy: null, updatedAt: new Date() },
    )
    .where(eq(waThreads.id, th.id));
  await record(tx, actor, {
    action: done ? "wa_thread.done" : "wa_thread.reopen",
    entityType: "wa_thread",
    entityId: th.id,
    before: { done: !!th.doneAt, unread: th.unread },
    after: { done },
  });
  return { id: th.id };
}

// ---- Test messages (development, tests and the demo only) -------------------------------------------

export const simulateInput = z.discriminatedUnion("from", [
  z.object({
    from: z.literal("lead"),
    leadId: z.uuid(),
    text: freeText(500).pipe(z.string().min(1)),
  }),
  z.object({ from: z.literal("new"), text: freeText(500).pipe(z.string().min(1)) }),
]);

/**
 * Pretend a buyer wrote, so the inbox can be tried without a WhatsApp Business account. Refused in
 * staging and production. "lead": from a lead the user can see (its own number); "new": from a
 * fictional +91 70000 number, which makes a new lead.
 */
export async function simulateIncoming(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof simulateInput>,
) {
  if (!canUseInbox(ctx)) throw new ForbiddenError();
  if (!fakeAllowed()) throw new ValidationError("Test messages are only for the demo.");
  let from: string;
  let profileName: string | null = null;
  if (input.from === "lead") {
    const lead = await getVisibleLead(tx, ctx, input.leadId);
    const [c] = await tx.select().from(contacts).where(eq(contacts.id, lead.contactId));
    const phone = await decryptOptional(tx, ctx.tenantId, F.phone, c?.phoneEnc ?? null);
    if (!phone || c?.anonymizedAt) throw new ValidationError("This lead has no mobile number.");
    from = phone.replace(/^\+/, "");
  } else {
    if (!can(ctx, "lead.create")) throw new ForbiddenError();
    const n = randomInt(10_000, 99_999);
    from = `9170000${n}`;
    profileName = `Test buyer ${n}`;
  }
  const res = await receiveInTx(tx, ctx.tenantId, actor, [
    {
      providerMessageId: `wamid.TEST${uuidv7().replace(/-/g, "")}`,
      from,
      at: new Date(),
      profileName,
      kind: "text",
      text: input.text,
      mediaType: null,
    },
  ]);
  await record(tx, actor, {
    action: "inbox.simulate",
    entityType: "lead",
    entityId: res.leadIds[0] ?? null,
    after: { from: input.from, newLead: res.newLeads > 0 },
  });
  return { leadId: res.leadIds[0] ?? null };
}
