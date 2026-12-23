import "server-only";
import { and, desc, eq, isNull, lt, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import { decryptField, decryptOptional } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  bookingPayments,
  bookings,
  buyerPortalLinks,
  consents,
  contacts,
  leads,
  messageTemplates,
  paymentReminders,
  projects,
  tenantSettings,
  tenants,
  units,
  users,
} from "@/server/db/schema";
import { env } from "@/server/env";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { PolicySubject } from "@/server/policy";
import { formatDate, formatINRFull, istDateKey, TZ } from "@/lib/format";
import {
  DEFAULT_REMINDER_SETTINGS,
  reminderSettings,
  SEND_FROM_HOUR,
  SEND_UNTIL_HOUR,
  type ReminderKind,
  type ReminderSettings,
  type SkipReason,
} from "@/lib/payment-reminders";
import { uuidv7 } from "@/lib/uuid";
import { getVisibleBooking } from "./bookings";
import { BUYER_TOKEN, buyerUrl } from "./buyer-portal";
import { hasWhatsappConsent, queueMessageForLead } from "./followups";
import { F } from "./leads";

type Subject = PolicySubject & { tenantId: string; userId: string };

/**
 * M21 payment reminders. A sweep (worker every 5 minutes, Vercel cron once a day) finds each open
 * instalment of a confirmed booking that falls due in one of the firm's chosen days, or is overdue
 * on its repeat day, and sends the buyer the firm's WhatsApp template (with WhatsApp consent) and/or
 * an email (with servicing consent). A unique row per instalment, kind and IST day means nothing is
 * sent twice, and only between 9 am and 8 pm IST. Staff can pause a booking or press Send now.
 */

const DAY_MS = 86_400_000;
const dayNumber = (d: string) =>
  Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY_MS);

export function istHour(now: Date) {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(
      now,
    ),
  );
}

// ---- Firm setting ---------------------------------------------------------------------------------

export async function reminderSettingsOf(tx: Tx): Promise<ReminderSettings> {
  const [s] = await tx.select({ v: tenantSettings.paymentReminders }).from(tenantSettings).limit(1);
  const parsed = reminderSettings.safeParse(s?.v ?? {});
  return parsed.success ? parsed.data : DEFAULT_REMINDER_SETTINGS;
}

export const reminderSettingsInput = reminderSettings;

export async function saveReminderSettings(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  input: ReminderSettings,
) {
  if (input.whatsappTemplateId) {
    const [tpl] = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(
        and(eq(messageTemplates.id, input.whatsappTemplateId), eq(messageTemplates.active, true)),
      );
    if (!tpl)
      throw new ValidationError("Pick an active template.", {
        whatsappTemplateId: ["Pick an active template."],
      });
  }
  if (input.enabled && !input.email && !input.whatsappTemplateId)
    throw new ValidationError("Turn on email or pick a WhatsApp template.");
  if (input.enabled && !input.daysBefore.length && !input.overdueEvery)
    throw new ValidationError("Pick at least one day to remind.");
  const before = await reminderSettingsOf(tx);
  const value = { ...input, daysBefore: [...input.daysBefore].sort((a, b) => b - a) };
  await tx
    .insert(tenantSettings)
    .values({ tenantId, paymentReminders: value })
    .onConflictDoUpdate({
      target: tenantSettings.tenantId,
      set: { paymentReminders: value, updatedAt: new Date() },
    });
  await record(tx, actor, {
    action: "settings.update",
    entityType: "tenant_settings",
    entityId: tenantId,
    before: { paymentReminders: before },
    after: { paymentReminders: value },
  });
  return value;
}

// ---- One reminder ----------------------------------------------------------------------------------

type OpenPayment = {
  id: string;
  bookingId: string;
  label: string;
  dueOn: string | null;
  amountPaise: bigint;
  receivedPaise: bigint;
};

export type EmailOut = { to: string; subject: string; text: string };

export async function servicingConsent(tx: Tx, contactId: string) {
  const [c] = await tx
    .select({ id: consents.id })
    .from(consents)
    .where(
      and(
        eq(consents.contactId, contactId),
        eq(consents.purpose, "servicing"),
        isNull(consents.withdrawnAt),
      ),
    )
    .limit(1);
  return !!c;
}

/** The buyer page link of a booking, if it has a live one. */
export async function liveBuyerUrl(tx: Tx, tenantId: string, bookingId: string) {
  const [l] = await tx
    .select({ tokenEnc: buyerPortalLinks.tokenEnc })
    .from(buyerPortalLinks)
    .where(and(eq(buyerPortalLinks.bookingId, bookingId), isNull(buyerPortalLinks.revokedAt)))
    .limit(1);
  return l
    ? buyerUrl(env().APP_URL, await decryptField(tx, tenantId, BUYER_TOKEN, l.tokenEnc))
    : null;
}

/**
 * Record and send one reminder. Returns null when one of this kind already went out today for this
 * instalment. Messages and emails are handed back so the caller sends them after the commit.
 */
async function remind(
  tx: Tx,
  tenantId: string,
  actor: AuditActor,
  p: OpenPayment,
  kind: ReminderKind,
  today: string,
  settings: ReminderSettings,
  sentBy: string | null,
) {
  const [row] = await tx
    .insert(paymentReminders)
    .values({
      id: uuidv7(),
      tenantId,
      bookingId: p.bookingId,
      paymentId: p.id,
      kind,
      sentOn: today,
      dueOn: p.dueOn,
      sentBy,
    })
    .onConflictDoNothing()
    .returning({ id: paymentReminders.id });
  if (!row) return null;

  const [b] = await tx
    .select({
      booking: bookings,
      lead: leads,
      contactId: contacts.id,
      buyerName: contacts.name,
      phoneEnc: contacts.phoneEnc,
      emailEnc: contacts.emailEnc,
      anonymizedAt: contacts.anonymizedAt,
      projectName: projects.name,
      unitNumber: units.unitNumber,
      agentName: users.name,
    })
    .from(bookings)
    .innerJoin(leads, eq(leads.id, bookings.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(projects, eq(projects.id, sql`coalesce(${bookings.projectId}, ${units.projectId})`))
    .leftJoin(users, eq(users.id, bookings.ownerId))
    .where(eq(bookings.id, p.bookingId))
    .limit(1);
  if (!b) throw new NotFoundError();
  const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
  const left = p.amountPaise - p.receivedPaise;
  const payment = {
    label: p.label,
    amount: formatINRFull(left),
    dueDate: p.dueOn ? formatDate(p.dueOn) : "",
  };
  const link = await liveBuyerUrl(tx, tenantId, b.booking.id);
  const reasons: SkipReason[] = [];
  let messageId: string | null = null;
  let email: EmailOut | null = null;

  if (settings.whatsappTemplateId) {
    const [tpl] = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(
        and(
          eq(messageTemplates.id, settings.whatsappTemplateId),
          eq(messageTemplates.active, true),
        ),
      );
    if (!tpl) reasons.push("template_off");
    else if (!b.phoneEnc || b.anonymizedAt) reasons.push("no_phone");
    else if (!(await hasWhatsappConsent(tx, b.contactId))) reasons.push("no_consent");
    else {
      const senderId = sentBy ?? b.booking.ownerId ?? b.lead.ownerId ?? b.booking.createdBy;
      messageId = (
        await queueMessageForLead(
          tx,
          tenantId,
          actor,
          b.lead,
          senderId,
          { templateId: tpl.id, custom: [] },
          null,
          { automated: true, payment, buyerUrl: link },
        )
      ).id;
    }
  }
  if (settings.email) {
    const to = b.anonymizedAt ? null : await decryptOptional(tx, tenantId, F.email, b.emailEnc);
    if (!to) reasons.push("no_email");
    else if (!(await servicingConsent(tx, b.contactId))) reasons.push("no_consent");
    else {
      const flat = [b.projectName, b.unitNumber].filter(Boolean).join(" · ");
      const overdue = kind === "overdue" || (p.dueOn !== null && p.dueOn < today);
      email = {
        to,
        subject: overdue
          ? `Payment overdue: ${p.label}${flat ? ` · ${flat}` : ""}`
          : `Payment reminder: ${p.label} due ${payment.dueDate}`,
        text: [
          `Dear ${b.buyerName},`,
          "",
          overdue
            ? `This is a reminder from ${firm?.name ?? "us"} that the instalment "${p.label}"${flat ? ` for ${flat}` : ""} was due on ${payment.dueDate}, and ${payment.amount} is still to be paid.`
            : `This is a reminder from ${firm?.name ?? "us"} that the instalment "${p.label}"${flat ? ` for ${flat}` : ""} of ${payment.amount} is due on ${payment.dueDate}.`,
          ...(link ? ["", `See your payment schedule and receipts: ${link}`] : []),
          "",
          `If you have already paid, please ignore this email or share the receipt with ${b.agentName ?? "your relationship manager"}.`,
        ].join("\n"),
      };
    }
  }
  if (!settings.whatsappTemplateId && !settings.email) reasons.push("no_channel");
  const skipReason = messageId || email ? null : (reasons[0] ?? "no_channel");
  await tx
    .update(paymentReminders)
    .set({ messageId, emailed: !!email, skipReason })
    .where(eq(paymentReminders.id, row.id));
  await record(tx, actor, {
    action: "payment_reminder.send",
    entityType: "booking",
    entityId: b.booking.id,
    after: { paymentId: p.id, kind, whatsapp: !!messageId, emailed: !!email, skipReason },
  });
  return { id: row.id, messageId, email, skipReason };
}

async function deliver(tenantId: string, messageIds: string[], emails: EmailOut[]) {
  if (messageIds.length) {
    const { scheduleMessage } = await import("@/server/jobs/messages");
    for (const id of messageIds) await scheduleMessage(tenantId, id);
  }
  if (emails.length) {
    const { sendEmail } = await import("@/server/notify");
    for (const e of emails)
      await sendEmail(e).catch((err: unknown) =>
        console.error("[reminders] email failed", err instanceof Error ? err.name : "unknown"),
      );
  }
}

// ---- The sweep -----------------------------------------------------------------------------------

/** Which reminder (if any) an open instalment is due for today. Pure, for tests. */
export function reminderDue(
  dueOn: string,
  today: string,
  s: ReminderSettings,
  overdueSent: number,
): Exclude<ReminderKind, "manual"> | null {
  const days = dayNumber(dueOn) - dayNumber(today);
  if (days > 0) return s.daysBefore.includes(days) ? "before" : null;
  if (days < 0 && s.overdueEvery > 0 && -days % s.overdueEvery === 0 && overdueSent < s.overdueMax)
    return "overdue";
  return null;
}

export async function sweepPaymentReminders(
  tenantId: string,
  now = new Date(),
  opts: { send?: typeof deliver } = {},
) {
  const hour = istHour(now);
  if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) return { sent: 0, skipped: 0 };
  const today = istDateKey(now);
  const result = await withTenant({ tenantId }, async (tx) => {
    const s = await reminderSettingsOf(tx);
    const out = { sent: 0, skipped: 0, messageIds: [] as string[], emails: [] as EmailOut[] };
    if (!s.enabled) return out;
    const open = await tx
      .select({
        id: bookingPayments.id,
        bookingId: bookingPayments.bookingId,
        label: bookingPayments.label,
        dueOn: bookingPayments.dueOn,
        amountPaise: bookingPayments.amountPaise,
        receivedPaise: bookingPayments.receivedPaise,
        overdueSent: sql<number>`(select count(*)::int from payment_reminders r where r.payment_id = "booking_payments"."id" and r.kind = 'overdue')`,
      })
      .from(bookingPayments)
      .innerJoin(bookings, eq(bookings.id, bookingPayments.bookingId))
      .where(
        and(
          notInArray(bookings.stage, ["tentative", "cancelled"]),
          isNull(bookings.remindersPausedAt),
          sql`${bookingPayments.dueOn} is not null`,
          sql`${bookingPayments.receivedPaise} < ${bookingPayments.amountPaise}`,
        ),
      );
    const actor: AuditActor = {
      tenantId,
      userId: null,
      kind: "system",
      requestId: "job:payment-reminders",
    };
    for (const p of open) {
      const kind = reminderDue(p.dueOn!, today, s, p.overdueSent);
      if (!kind) continue;
      const r = await remind(tx, tenantId, actor, p, kind, today, s, null);
      if (!r) continue;
      if (r.skipReason) out.skipped++;
      else out.sent++;
      if (r.messageId) out.messageIds.push(r.messageId);
      if (r.email) out.emails.push(r.email);
    }
    return out;
  });
  await (opts.send ?? deliver)(tenantId, result.messageIds, result.emails);
  return { sent: result.sent, skipped: result.skipped };
}

// ---- Staff --------------------------------------------------------------------------------------

export const sendNowInput = z.object({ paymentId: z.uuid() });

/** Send now: once per instalment a day, even when reminders are off or paused for the booking. */
export async function sendReminderNow(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof sendNowInput>,
  now = new Date(),
) {
  const [p] = await tx
    .select()
    .from(bookingPayments)
    .where(eq(bookingPayments.id, input.paymentId))
    .limit(1);
  if (!p) throw new NotFoundError();
  const b = await getVisibleBooking(tx, ctx, p.bookingId);
  if (b.stage === "cancelled" || b.stage === "tentative")
    throw new ValidationError("Reminders go only for confirmed bookings.");
  if (p.receivedPaise >= p.amountPaise) throw new ValidationError("This instalment is paid.");
  const s = await reminderSettingsOf(tx);
  if (!s.email && !s.whatsappTemplateId)
    throw new ValidationError("Set up reminders in Settings → Buyer page first.");
  const r = await remind(tx, ctx.tenantId, actor, p, "manual", istDateKey(now), s, ctx.userId);
  if (!r) throw new ValidationError("A reminder for this instalment already went out today.");
  return r;
}

export { deliver as deliverReminders };

export const pauseInput = z.object({ bookingId: z.uuid(), paused: z.boolean() });

export async function setRemindersPaused(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof pauseInput>,
) {
  const b = await getVisibleBooking(tx, ctx, input.bookingId);
  if (!!b.remindersPausedAt === input.paused) return { paused: input.paused };
  await tx
    .update(bookings)
    .set({ remindersPausedAt: input.paused ? new Date() : null })
    .where(eq(bookings.id, b.id));
  await record(tx, actor, {
    action: input.paused ? "booking.reminders.pause" : "booking.reminders.resume",
    entityType: "booking",
    entityId: b.id,
    before: { paused: !input.paused },
    after: { paused: input.paused },
  });
  return { paused: input.paused };
}

export type ReminderHistoryRow = {
  id: string;
  kind: ReminderKind;
  sentOn: string;
  paymentLabel: string;
  whatsapp: boolean;
  emailed: boolean;
  skipReason: SkipReason | null;
  byName: string | null;
};

/** The reminders card on a booking: on or paused, the next unpaid instalment, recent reminders. */
export async function bookingReminders(tx: Tx, ctx: Subject, bookingId: string) {
  const b = await getVisibleBooking(tx, ctx, bookingId);
  const s = await reminderSettingsOf(tx);
  const history = await tx
    .select({
      id: paymentReminders.id,
      kind: paymentReminders.kind,
      sentOn: paymentReminders.sentOn,
      paymentLabel: bookingPayments.label,
      messageId: paymentReminders.messageId,
      emailed: paymentReminders.emailed,
      skipReason: paymentReminders.skipReason,
      byName: users.name,
    })
    .from(paymentReminders)
    .innerJoin(bookingPayments, eq(bookingPayments.id, paymentReminders.paymentId))
    .leftJoin(users, eq(users.id, paymentReminders.sentBy))
    .where(eq(paymentReminders.bookingId, b.id))
    .orderBy(desc(paymentReminders.createdAt))
    .limit(10);
  const open = await tx
    .select({
      id: bookingPayments.id,
      label: bookingPayments.label,
      dueOn: bookingPayments.dueOn,
      amountPaise: bookingPayments.amountPaise,
      receivedPaise: bookingPayments.receivedPaise,
    })
    .from(bookingPayments)
    .where(
      and(
        eq(bookingPayments.bookingId, b.id),
        sql`${bookingPayments.receivedPaise} < ${bookingPayments.amountPaise}`,
      ),
    )
    .orderBy(sql`${bookingPayments.dueOn} asc nulls last`, bookingPayments.position);
  return {
    bookingId: b.id,
    active: b.stage !== "cancelled" && b.stage !== "tentative",
    firmOn: s.enabled,
    channels: { email: s.email, whatsapp: !!s.whatsappTemplateId },
    paused: !!b.remindersPausedAt,
    open: open.map((p) => ({
      id: p.id,
      label: p.label,
      dueOn: p.dueOn,
      leftPaise: (p.amountPaise - p.receivedPaise).toString(),
    })),
    history: history.map((h): ReminderHistoryRow => ({
      id: h.id,
      kind: h.kind,
      sentOn: h.sentOn,
      paymentLabel: h.paymentLabel,
      whatsapp: !!h.messageId,
      emailed: h.emailed,
      skipReason: (h.skipReason as SkipReason | null) ?? null,
      byName: h.byName,
    })),
  };
}

// ---- Retention -----------------------------------------------------------------------------------

/** Reminder history is kept two years. */
export async function prunePaymentReminders(tx: Tx, now = new Date()) {
  const cutoff = istDateKey(new Date(now.getTime() - 730 * DAY_MS));
  const gone = await tx
    .delete(paymentReminders)
    .where(lt(paymentReminders.sentOn, cutoff))
    .returning({ id: paymentReminders.id });
  return gone.length;
}
