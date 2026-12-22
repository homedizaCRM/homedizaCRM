import "server-only";
import { and, count, desc, eq, gt, ilike, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { decryptField, decryptOptional } from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import {
  contacts,
  leads,
  messages,
  messageTemplates,
  pipelineStages,
  users,
  waThreads,
} from "@/server/db/schema";
import { hasWhatsappConsent, MESSAGE_BODY } from "@/server/domain/followups";
import { F, getVisibleLead, leadVisible, phoneView } from "@/server/domain/leads";
import { THREAD_PREVIEW } from "@/server/domain/wa-threads";
import { fakeAllowed } from "@/server/integrations/whatsapp";
import { defineQuery } from "@/server/ops/define";
import { can, canUseInbox, ForbiddenError, type PolicySubject } from "@/server/policy";
import { INBOX_FILTERS, windowEndsAt, windowOpen, type InboxFilter } from "@/lib/whatsapp-inbox";
import { templateOptions, whatsappMode } from "./followups";

type Ctx = PolicySubject & { tenantId: string };

const LIST_MAX = 100;
const CHAT_MAX = 200;

function filterWhere(ctx: Ctx, f: InboxFilter) {
  switch (f) {
    case "mine":
      return and(eq(leads.ownerId, ctx.userId), isNull(waThreads.doneAt));
    case "unassigned":
      return and(isNull(leads.ownerId), isNull(waThreads.doneAt));
    case "all":
      return isNull(waThreads.doneAt);
    case "done":
      return isNotNull(waThreads.doneAt);
  }
}

/** Chats in the caller's lead scope, newest first, with unread counts per tab. */
export async function inboxList(tx: Tx, ctx: Ctx, filter: InboxFilter, q: string | null) {
  if (!canUseInbox(ctx)) throw new ForbiddenError();
  const term = q?.replace(/[%_\\]/g, "").trim();
  const rows = await tx
    .select({
      leadId: leads.id,
      name: contacts.name,
      ownerId: leads.ownerId,
      ownerName: users.name,
      stage: pipelineStages.name,
      stageTone: pipelineStages.tone,
      lastMessageAt: waThreads.lastMessageAt,
      lastDirection: waThreads.lastDirection,
      lastInboundAt: waThreads.lastInboundAt,
      previewEnc: waThreads.previewEnc,
      unread: waThreads.unread,
      doneAt: waThreads.doneAt,
    })
    .from(waThreads)
    .innerJoin(leads, eq(leads.id, waThreads.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .leftJoin(users, eq(users.id, leads.ownerId))
    .where(
      and(
        leadVisible(ctx),
        filterWhere(ctx, filter),
        term && term.length >= 2 ? ilike(contacts.name, `%${term}%`) : undefined,
      ),
    )
    .orderBy(desc(waThreads.lastMessageAt))
    .limit(LIST_MAX);
  const unreadRows = await tx
    .select({
      mine: sql<number>`count(*) FILTER (WHERE ${leads.ownerId} = ${ctx.userId})`.mapWith(Number),
      unassigned: sql<number>`count(*) FILTER (WHERE ${leads.ownerId} IS NULL)`.mapWith(Number),
      all: count(),
    })
    .from(waThreads)
    .innerJoin(leads, eq(leads.id, waThreads.leadId))
    .where(and(leadVisible(ctx), isNull(waThreads.doneAt), gt(waThreads.unread, 0)));
  const now = new Date();
  return {
    filter,
    q: term ?? "",
    unread: unreadRows[0] ?? { mine: 0, unassigned: 0, all: 0 },
    rows: await Promise.all(
      rows.map(async ({ previewEnc, lastInboundAt, ...r }) => ({
        ...r,
        preview: await decryptOptional(tx, ctx.tenantId, THREAD_PREVIEW, previewEnc),
        windowOpen: windowOpen(lastInboundAt, now),
      })),
    ),
  };
}
export type InboxListData = Awaited<ReturnType<typeof inboxList>>;

/** One lead's WhatsApp conversation (both directions), oldest first, for a lead in scope. */
export async function chatFor(tx: Tx, ctx: Ctx, leadId: string) {
  if (!canUseInbox(ctx)) throw new ForbiddenError();
  const lead = await getVisibleLead(tx, ctx, leadId);
  const [c] = await tx.select().from(contacts).where(eq(contacts.id, lead.contactId));
  const [stage] = await tx
    .select({ name: pipelineStages.name, tone: pipelineStages.tone })
    .from(pipelineStages)
    .where(eq(pipelineStages.id, lead.stageId));
  const [owner] = lead.ownerId
    ? await tx.select({ name: users.name }).from(users).where(eq(users.id, lead.ownerId))
    : [];
  const [th] = await tx.select().from(waThreads).where(eq(waThreads.leadId, lead.id));
  const recent = await tx
    .select({
      id: messages.id,
      direction: messages.direction,
      kind: messages.kind,
      mediaType: messages.mediaType,
      template: sql<string | null>`coalesce(${messageTemplates.label}, ${messages.templateName})`,
      bodyEnc: messages.bodyEnc,
      status: messages.status,
      error: messages.error,
      at: messages.createdAt,
      sentBy: users.name,
    })
    .from(messages)
    .leftJoin(messageTemplates, eq(messageTemplates.id, messages.templateId))
    .leftJoin(users, eq(users.id, messages.sentBy))
    .where(and(eq(messages.leadId, lead.id), eq(messages.channel, "whatsapp")))
    .orderBy(desc(messages.createdAt))
    .limit(CHAT_MAX);
  const list = await Promise.all(
    recent.reverse().map(async ({ bodyEnc, ...m }) => ({
      ...m,
      text: bodyEnc ? await decryptField(tx, ctx.tenantId, MESSAGE_BODY, bodyEnc) : null,
    })),
  );
  const phone = await decryptOptional(tx, ctx.tenantId, F.phone, c?.phoneEnc ?? null);
  const canSend = can(ctx, "lead.update");
  const hasPhone = !!phone && !c?.anonymizedAt;
  const consent = c ? await hasWhatsappConsent(tx, c.id) : false;
  const lastIn = th?.lastInboundAt ?? null;
  return {
    lead: {
      id: lead.id,
      name: c?.name ?? "—",
      firstName: (c?.name ?? "").split(/\s+/)[0] ?? "",
      stage: stage?.name ?? "—",
      stageTone: stage?.tone ?? "neutral",
      ownerName: owner?.name ?? null,
      phone: phoneView(ctx, hasPhone ? phone : null),
    },
    thread: th ? { unread: th.unread, done: !!th.doneAt, lastInboundAt: lastIn } : null,
    messages: list,
    window: {
      open: windowOpen(lastIn),
      endsAt: windowEndsAt(lastIn),
    },
    whatsapp: { mode: await whatsappMode(tx), consent, hasPhone },
    templates: canSend ? await templateOptions(tx) : [],
    can: { send: canSend, simulate: canSend && fakeAllowed() },
  };
}
export type ChatData = Awaited<ReturnType<typeof chatFor>>;

export const inboxListQuery = defineQuery({
  name: "inbox.list",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({
    filter: z.enum(INBOX_FILTERS).default("mine"),
    q: z.string().max(60).nullable().default(null),
  }),
  probe: null,
  probeExemptReason:
    "Lists chats under the caller's own lead scope (leadVisible) in the session's firm; covered by test/db/wa-inbox.test.ts.",
  handler: ({ tx, ctx, input }) => inboxList(tx, ctx, input.filter, input.q),
});

export const chatQuery = defineQuery({
  name: "inbox.chat",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: ({ tx, ctx, input }) => chatFor(tx, ctx, input.leadId),
});

/** For the sidebar: chats with unread buyer messages that the user can see (open ones only). */
export async function unreadChats(tx: Tx, ctx: Ctx) {
  if (!canUseInbox(ctx)) return 0;
  const [r] = await tx
    .select({ n: count() })
    .from(waThreads)
    .innerJoin(leads, eq(leads.id, waThreads.leadId))
    .where(and(leadVisible(ctx), isNull(waThreads.doneAt), gt(waThreads.unread, 0)));
  return r?.n ?? 0;
}

export const inboxUnreadQuery = defineQuery({
  name: "inbox.unread",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({}),
  probe: null,
  probeExemptReason:
    "A count of the caller's own visible chats (leadVisible) in the session's firm; no ids taken.",
  handler: ({ tx, ctx }) => unreadChats(tx, ctx),
});
