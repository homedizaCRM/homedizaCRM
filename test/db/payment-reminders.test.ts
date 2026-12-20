/**
 * M21 payment reminders: the firm's days before and overdue repeats, consent and channel checks,
 * once a day per instalment, daytime only, pause per booking, and Send now.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { decryptField, encryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import { consents, messageTemplates } from "@/server/db/schema";
import {
  reminderDue,
  sweepPaymentReminders,
  type EmailOut,
} from "@/server/domain/payment-reminders";
import { registry } from "@/server/ops/registry";
import { DEFAULT_REMINDER_SETTINGS } from "@/lib/payment-reminders";
import { istDateKey } from "@/lib/format";
import { uuidv7 } from "@/lib/uuid";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "reminder-test" };
const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const err = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
};
const rows = (sql: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);

/** 10:30 IST today, so the daytime rule lets reminders out. */
const morning = () => {
  const d = new Date();
  return new Date(`${istDateKey(d)}T05:00:00Z`);
};
const shift = (days: number) => istDateKey(new Date(morning().getTime() + days * 86_400_000));

let t: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
const sent: { messages: string[]; emails: EmailOut[] } = { messages: [], emails: [] };
const capture = async (_t: string, m: string[], e: EmailOut[]) => {
  sent.messages.push(...m);
  sent.emails.push(...e);
};
const sweep = (now = morning()) => sweepPaymentReminders(t.tenantId, now, { send: capture });
const dueIn = (days: number) =>
  rows("UPDATE booking_payments SET due_on = $1 WHERE id = $2", [shift(days), t.bookingPaymentId]);
const reminders = () =>
  rows(
    "SELECT kind, sent_on, skip_reason, emailed, message_id, sent_by FROM payment_reminders WHERE payment_id = $1 ORDER BY created_at",
    [t.bookingPaymentId],
  );
const clear = () => rows("DELETE FROM payment_reminders WHERE tenant_id = $1", [t.tenantId]);

beforeAll(async () => {
  t = await buildTenant("Remind");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  await clear();
});

describe("when a reminder is due", () => {
  const s = { ...DEFAULT_REMINDER_SETTINGS, enabled: true, daysBefore: [7, 1], overdueEvery: 7 };
  it("follows the days before and the overdue repeat", () => {
    expect(reminderDue("2027-01-08", "2027-01-01", s, 0)).toBe("before");
    expect(reminderDue("2027-01-02", "2027-01-01", s, 0)).toBe("before");
    expect(reminderDue("2027-01-04", "2027-01-01", s, 0)).toBeNull();
    expect(reminderDue("2027-01-01", "2027-01-01", s, 0)).toBeNull();
    expect(reminderDue("2026-12-25", "2027-01-01", s, 0)).toBe("overdue");
    expect(reminderDue("2026-12-25", "2027-01-01", s, 3)).toBeNull();
    expect(reminderDue("2026-12-27", "2027-01-01", s, 0)).toBeNull();
    expect(reminderDue("2026-12-25", "2027-01-01", { ...s, overdueEvery: 0 }, 0)).toBeNull();
  });
});

describe("settings", () => {
  it("only settings managers change them, and a channel is needed", async () => {
    expect(
      await err(call("paymentReminders.settings", agent, { enabled: true, email: true })),
    ).toBe("forbidden");
    expect(
      await err(
        call("paymentReminders.settings", owner, {
          enabled: true,
          email: false,
          whatsappTemplateId: null,
        }),
      ),
    ).toBe("validation");
    await call("paymentReminders.settings", owner, {
      enabled: true,
      email: true,
      daysBefore: [1, 7, 7, 4],
      overdueEvery: 7,
      overdueMax: 2,
    });
    const [s] = await rows("SELECT payment_reminders FROM tenant_settings WHERE tenant_id = $1", [
      t.tenantId,
    ]);
    expect(s!.payment_reminders).toMatchObject({ enabled: true, daysBefore: [7, 1] });
  });
});

describe("the sweep", () => {
  it("records a skip when the buyer has no email, and never repeats in a day", async () => {
    await dueIn(7);
    expect(await sweep()).toEqual({ sent: 0, skipped: 1 });
    expect(await sweep()).toEqual({ sent: 0, skipped: 0 });
    const r = await reminders();
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "before", skip_reason: "no_email", emailed: false });
  });

  it("emails the amount, the due date and the buyer page link (servicing consent)", async () => {
    await withTenant({ tenantId: t.tenantId }, async (tx) => {
      const enc = await encryptField(
        tx,
        t.tenantId,
        { table: "contacts", column: "email" },
        "remind.buyer@example.com",
      );
      await asAdmin((c) =>
        c.query("UPDATE contacts SET email_enc = $1 WHERE id = $2", [enc, t.contactId]),
      );
    });
    await clear();
    await dueIn(1);
    expect(await sweep()).toEqual({ sent: 1, skipped: 0 });
    const e = sent.emails.at(-1)!;
    expect(e.to).toBe("remind.buyer@example.com");
    expect(e.subject).toContain("Payment reminder");
    expect(e.text).toContain("₹1,00,000");
    expect(e.text).toContain(`/b/${t.tenantId}.`);
    // The audit trail has outcomes, never the address.
    const audit = await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'payment_reminder.send'",
      [t.tenantId],
    );
    expect(audit.length).toBe(2);
    expect(JSON.stringify(audit)).not.toContain("remind.buyer");
  });

  it("stays quiet at night, for paused bookings and for paid instalments", async () => {
    await clear();
    const night = new Date(`${shift(0)}T17:30:00Z`); // 11 pm IST
    expect(await sweep(night)).toEqual({ sent: 0, skipped: 0 });
    await call("paymentReminders.pause", owner, { bookingId: t.bookingId, paused: true });
    expect(await sweep()).toEqual({ sent: 0, skipped: 0 });
    await call("paymentReminders.pause", owner, { bookingId: t.bookingId, paused: false });
    await rows("UPDATE booking_payments SET received_paise = amount_paise WHERE id = $1", [
      t.bookingPaymentId,
    ]);
    expect(await sweep()).toEqual({ sent: 0, skipped: 0 });
    await rows("UPDATE booking_payments SET received_paise = 0 WHERE id = $1", [
      t.bookingPaymentId,
    ]);
    expect(await sweep()).toEqual({ sent: 1, skipped: 0 });
  });

  it("repeats while overdue up to the firm's limit", async () => {
    await clear();
    await dueIn(-7);
    expect(await sweep()).toEqual({ sent: 1, skipped: 0 });
    expect(sent.emails.at(-1)!.subject).toContain("Payment overdue");
    // Two overdue reminders already (the limit is 2): nothing more.
    await rows(
      "INSERT INTO payment_reminders (id, tenant_id, booking_id, payment_id, kind, sent_on) VALUES ($1, $2, $3, $4, 'overdue', $5)",
      [uuidv7(), t.tenantId, t.bookingId, t.bookingPaymentId, shift(-7)],
    );
    await dueIn(-14);
    expect(await sweep()).toEqual({ sent: 0, skipped: 0 });
  });

  it("sends the firm's WhatsApp template with the instalment filled in", async () => {
    await clear();
    const templateId = uuidv7();
    await withTenant({ tenantId: t.tenantId, userId: t.ownerUserId }, async (tx) => {
      await tx.insert(messageTemplates).values({
        id: templateId,
        tenantId: t.tenantId,
        name: "payment_reminder",
        label: "Payment reminder",
        body: "Hi {{1}}, {{2}} of {{3}} is due on {{4}}. {{5}}",
        variables: [
          { field: "lead.first_name", fallback: null },
          { field: "payment.label", fallback: null },
          { field: "payment.amount", fallback: null },
          { field: "payment.due_date", fallback: null },
          { field: "buyer.link", fallback: "" },
        ],
      });
      await tx.insert(consents).values({
        tenantId: t.tenantId,
        contactId: t.contactId,
        purpose: "whatsapp",
        source: "walk_in",
        recordedBy: t.ownerUserId,
      });
    });
    await call("paymentReminders.settings", owner, {
      enabled: true,
      email: false,
      whatsappTemplateId: templateId,
      daysBefore: [7],
      overdueEvery: 0,
      overdueMax: 1,
    });
    await dueIn(7);
    expect(await sweep()).toEqual({ sent: 1, skipped: 0 });
    const [r] = await reminders();
    expect(r!.message_id).toBeTruthy();
    expect(sent.messages).toContain(r!.message_id);
    const [m] = await rows("SELECT body_enc FROM messages WHERE id = $1", [r!.message_id]);
    const body = await withTenant({ tenantId: t.tenantId }, (tx) =>
      decryptField(tx, t.tenantId, { table: "messages", column: "body" }, m!.body_enc as string),
    );
    expect(body).toContain("₹1,00,000");
    expect(body).toContain(`/b/${t.tenantId}.`);
  });
});

describe("send now", () => {
  it("lets booking managers send once a day, and records who", async () => {
    await clear();
    expect(
      await err(call("paymentReminders.sendNow", agent, { paymentId: t.bookingPaymentId })),
    ).toBe("forbidden");
    const r = await call<{ whatsapp: boolean }>("paymentReminders.sendNow", owner, {
      paymentId: t.bookingPaymentId,
    });
    expect(r.whatsapp).toBe(true);
    expect(JSON.stringify(r)).not.toContain("@");
    const [row] = await reminders();
    expect(row).toMatchObject({ kind: "manual", sent_by: t.ownerUserId });
    expect(
      await err(call("paymentReminders.sendNow", owner, { paymentId: t.bookingPaymentId })),
    ).toBe("validation");
    const card = await call<{ history: { kind: string; byName: string | null }[] }>(
      "paymentReminders.forBooking",
      owner,
      { bookingId: t.bookingId },
    );
    expect(card.history[0]).toMatchObject({ kind: "manual" });
  });
});

describe("payment statement", () => {
  it("renders for staff, and for the buyer only with a session; both audited", async () => {
    const { statementForBuyer, statementForStaff, verifyBuyerDigits } =
      await import("@/server/domain/buyer-portal");
    const { renderStatementPdf } = await import("@/server/pdf/statement");
    const staff = await withTenant({ tenantId: t.tenantId, userId: t.ownerUserId }, (tx) =>
      statementForStaff(tx, owner, t.bookingId),
    );
    expect(staff.view.payments).toHaveLength(1);
    const bytes = await renderStatementPdf(
      { ...staff, today: shift(0), by: "Owner", at: "now" },
      (k) => k,
    );
    expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");

    expect(await statementForBuyer(t.buyerLinkToken, null, meta)).toBeNull();
    const [c] = await rows("SELECT phone_enc FROM contacts WHERE id = $1", [t.contactId]);
    const phone = await withTenant({ tenantId: t.tenantId }, (tx) =>
      decryptField(tx, t.tenantId, { table: "contacts", column: "phone" }, c!.phone_enc as string),
    );
    const s = await verifyBuyerDigits(t.buyerLinkToken, phone.slice(-4), meta);
    if (!s.ok) throw new Error(s.reason);
    const mine = await statementForBuyer(t.buyerLinkToken, s.session, meta);
    expect(mine?.view.buyerName).toContain(t.marker);
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'buyer_portal.statement'",
      [t.tenantId],
    );
    expect(n!.n).toBe(1);
  });
});
