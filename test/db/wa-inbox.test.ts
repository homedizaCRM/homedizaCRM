/**
 * M29 WhatsApp inbox: reading buyer messages from the webhook body, putting them on the right lead
 * (or a new one, with consent), unread counts and notifications, the 24-hour reply window, replies,
 * done and read, test messages, scope, merge, retention-style clearing on erasure, and audit.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { eq } from "drizzle-orm";
import { blindIndex, decryptField, encryptField } from "@/server/crypto";
import { withTenant } from "@/server/db/client";
import { contacts, leads } from "@/server/db/schema";
import { receiveWaMessages } from "@/server/domain/wa-inbox";
import { parseInboundMessages, type WaInbound } from "@/server/integrations/whatsapp";
import { runMessage } from "@/server/jobs/messages";
import { registry } from "@/server/ops/registry";
import type { ChatData, InboxListData } from "@/server/queries/wa-inbox";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "inbox-test" };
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

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let phone: string;
let phone2: string;
let n = 0;
const msg = (from: string, text: string | null, extra: Partial<WaInbound> = {}): WaInbound => ({
  providerMessageId: `wamid.test.${Date.now()}.${n++}`,
  from: from.replace(/^\+/, ""),
  at: new Date(),
  profileName: null,
  kind: "text",
  text,
  mediaType: null,
  ...extra,
});
const thread = async (leadId: string) =>
  (await rows("SELECT * FROM wa_threads WHERE lead_id = $1", [leadId]))[0] as
    | {
        unread: number;
        last_direction: string;
        done_at: Date | null;
        preview_enc: string | null;
        last_inbound_at: Date | null;
      }
    | undefined;

beforeAll(async () => {
  t = await buildTenant("Inbox");
  other = await buildTenant("InboxOther");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  const cs = (await rows("SELECT id, phone_enc FROM contacts WHERE id = ANY($1)", [
    [t.contactId],
  ])) as { phone_enc: string }[];
  phone = await withTenant({ tenantId: t.tenantId }, (tx) =>
    decryptField(tx, t.tenantId, { table: "contacts", column: "phone" }, cs[0]!.phone_enc),
  );
  // The fixture's second buyer can share the first one's number; give them their own.
  phone2 = "+919822233344";
  await withTenant({ tenantId: t.tenantId }, async (tx) => {
    const [l2] = await tx
      .select({ contactId: leads.contactId })
      .from(leads)
      .where(eq(leads.id, t.leadId2));
    await tx
      .update(contacts)
      .set({
        phoneEnc: await encryptField(
          tx,
          t.tenantId,
          { table: "contacts", column: "phone" },
          phone2,
        ),
        phoneHash: blindIndex(t.tenantId, "phone", phone2),
      })
      .where(eq(contacts.id, l2!.contactId));
  });
});

describe("webhook body", () => {
  it("reads text, buttons and media captions; skips reactions and bad numbers", () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ wa_id: "919800000001", profile: { name: "Riya Shah" } }],
                messages: [
                  {
                    id: "wamid.A",
                    from: "919800000001",
                    timestamp: "1766400000",
                    type: "text",
                    text: { body: "Is 3 BHK available?" },
                  },
                  {
                    id: "wamid.B",
                    from: "919800000001",
                    type: "image",
                    image: { caption: "This one" },
                  },
                  { id: "wamid.C", from: "919800000001", type: "voice", voice: {} },
                  { id: "wamid.D", from: "919800000001", type: "reaction", reaction: {} },
                  { id: "wamid.E", from: "abc", type: "text", text: { body: "x" } },
                  {
                    id: "wamid.F",
                    from: "919800000001",
                    type: "button",
                    button: { text: "Yes, call me" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const got = parseInboundMessages(body);
    expect(got.map((g) => g.providerMessageId)).toEqual([
      "wamid.A",
      "wamid.B",
      "wamid.C",
      "wamid.F",
    ]);
    expect(got[0]).toMatchObject({
      kind: "text",
      text: "Is 3 BHK available?",
      profileName: "Riya Shah",
      at: new Date(1766400000 * 1000),
    });
    expect(got[1]).toMatchObject({ kind: "media", mediaType: "image", text: "This one" });
    expect(got[2]).toMatchObject({ kind: "media", mediaType: "audio", text: null });
    expect(got[3]!.text).toBe("Yes, call me");
    expect(parseInboundMessages({ nope: 1 })).toEqual([]);
  });
});

describe("receiving", () => {
  it("puts a known buyer's message on their lead, encrypted, and records WhatsApp consent", async () => {
    const before = (await thread(t.leadId))!.unread;
    const m = msg(phone, "Can I visit on Sunday?");
    const r = await receiveWaMessages(t.tenantId, [m, m]);
    expect(r).toMatchObject({ stored: 1, newLeads: 0, leadIds: [t.leadId] });
    const [row] = (await rows(
      "SELECT direction, kind, status, body_enc, template_name FROM messages WHERE provider_message_id = $1",
      [m.providerMessageId],
    )) as {
      direction: string;
      kind: string;
      status: string;
      body_enc: string;
      template_name: null;
    }[];
    expect(row).toMatchObject({
      direction: "in",
      kind: "text",
      status: "received",
      template_name: null,
    });
    expect(row!.body_enc).not.toContain("Sunday");
    expect((await thread(t.leadId))!.unread).toBe(before + 1);
    const consent = await rows(
      "SELECT source FROM consents WHERE contact_id = $1 AND purpose = 'whatsapp' AND withdrawn_at IS NULL",
      [t.contactId],
    );
    expect(consent.map((c) => c.source)).toContain("whatsapp");
    // A repeat of the same provider id is ignored.
    expect((await receiveWaMessages(t.tenantId, [m])).stored).toBe(0);
    const audit = (await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'message.receive' ORDER BY seq DESC LIMIT 1",
      [t.tenantId],
    )) as { after: Record<string, unknown> }[];
    expect(audit[0]!.after).toMatchObject({ leadId: t.leadId, kind: "text", newLead: false });
    expect(JSON.stringify(audit[0]!.after)).not.toContain("Sunday");
    const timeline = await rows(
      "SELECT 1 FROM activities WHERE lead_id = $1 AND kind = 'whatsapp_in'",
      [t.leadId],
    );
    expect(timeline.length).toBeGreaterThan(0);
  });

  it("makes a new lead from a new number, with consent, and rings its owner", async () => {
    const m = msg("+919811122233", "Hi, I saw your ad for Sabarmati Skyline", {
      profileName: "Riya Shah",
    });
    const r = await receiveWaMessages(t.tenantId, [m]);
    expect(r.newLeads).toBe(1);
    const leadId = r.leadIds[0]!;
    const [lead] = (await rows(
      "SELECT l.source, l.first_response_due_at, c.name, c.id AS contact_id FROM leads l JOIN contacts c ON c.id = l.contact_id WHERE l.id = $1",
      [leadId],
    )) as {
      source: string;
      first_response_due_at: Date | null;
      name: string;
      contact_id: string;
    }[];
    expect(lead).toMatchObject({ source: "whatsapp", name: "Riya Shah" });
    expect(lead!.first_response_due_at).not.toBeNull();
    const consents = (await rows(
      "SELECT purpose, source, notice_version FROM consents WHERE contact_id = $1 ORDER BY purpose",
      [lead!.contact_id],
    )) as { purpose: string; source: string }[];
    expect(consents.map((c) => `${c.purpose}:${c.source}`)).toEqual([
      "servicing:whatsapp",
      "whatsapp:whatsapp",
    ]);
    expect((await thread(leadId))!.unread).toBe(1);
    const audit = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND entity_id = $2 AND action = 'lead.create'",
      [t.tenantId, leadId],
    );
    expect(audit.length).toBe(1);
  });

  it("never names a lead after an Aadhaar-looking profile name", async () => {
    const r = await receiveWaMessages(t.tenantId, [
      msg("+919811122244", "Hello", { profileName: "2345 6789 0123" }),
    ]);
    const [c] = (await rows(
      "SELECT c.name FROM leads l JOIN contacts c ON c.id = l.contact_id WHERE l.id = $1",
      [r.leadIds[0]],
    )) as { name: string }[];
    expect(c!.name).toBe("WhatsApp enquiry");
  });

  it("does not take a STOP message as consent", async () => {
    const r = await receiveWaMessages(t.tenantId, [msg(phone2, "STOP")]);
    expect(r.leadIds).toEqual([t.leadId2]);
    const consent = await rows(
      "SELECT 1 FROM consents WHERE contact_id = (SELECT contact_id FROM leads WHERE id = $1) AND purpose = 'whatsapp'",
      [t.leadId2],
    );
    expect(consent.length).toBe(0);
    // So a free reply is refused until consent is recorded.
    expect(await err(call("inbox.reply", owner, { leadId: t.leadId2, text: "Sorry!" }))).toBe(
      "validation",
    );
  });
});

describe("lists and chats", () => {
  it("lists chats under lead scope, with unread counts", async () => {
    const all = await call<InboxListData>("inbox.list", owner, { filter: "all" });
    expect(all.rows.some((r) => r.leadId === t.leadId)).toBe(true);
    const mine = await call<InboxListData>("inbox.list", agent, { filter: "mine" });
    const row = mine.rows.find((r) => r.leadId === t.leadId)!;
    expect(row.preview).toBe("Can I visit on Sunday?");
    expect(row.windowOpen).toBe(true);
    expect(mine.unread.mine).toBeGreaterThan(0);
    const theirs = await call<InboxListData>("inbox.list", other.ownerCtx, { filter: "all" });
    expect(theirs.rows.some((r) => r.leadId === t.leadId)).toBe(false);
    expect(await err(call("inbox.chat", other.ownerCtx, { leadId: t.leadId }))).toBe("not_found");
  });

  it("shows the conversation both ways, with the phone masked for users who can't reveal it", async () => {
    const chat = await call<ChatData>("inbox.chat", agent, { leadId: t.leadId });
    expect(
      chat.messages.some((m) => m.direction === "in" && m.text === "Can I visit on Sunday?"),
    ).toBe(true);
    expect(chat.window.open).toBe(true);
    expect(chat.whatsapp.consent).toBe(true);
    expect(chat.can.simulate).toBe(true);
    const tele = await call<ChatData>("inbox.chat", owner, { leadId: t.leadId });
    expect(tele.lead.phone?.display).toBeTruthy();
  });

  it("opening a chat clears unread once", async () => {
    await call("inbox.read", agent, { leadId: t.leadId });
    expect((await thread(t.leadId))!.unread).toBe(0);
    await call("inbox.read", agent, { leadId: t.leadId });
    const audit = await rows(
      "SELECT 1 FROM audit_events WHERE tenant_id = $1 AND action = 'wa_thread.read'",
      [t.tenantId],
    );
    expect(audit.length).toBe(1);
  });
});

describe("replies", () => {
  it("sends a free reply inside the 24-hour window", async () => {
    await receiveWaMessages(t.tenantId, [msg(phone, "Also, is parking included?")]);
    const { id } = await call<{ id: string }>("inbox.reply", agent, {
      leadId: t.leadId,
      text: "Yes, one covered parking is included.",
    });
    const th = (await thread(t.leadId))!;
    expect(th).toMatchObject({ unread: 0, last_direction: "out" });
    expect((await runMessage(t.tenantId, id)).status).toBe("sent");
    const [m] = (await rows("SELECT status, kind, template_name FROM messages WHERE id = $1", [
      id,
    ])) as { status: string; kind: string; template_name: string | null }[];
    expect(m).toMatchObject({ kind: "text", template_name: null });
    expect(["sent", "delivered"]).toContain(m!.status);
    const audit = (await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND entity_id = $2 AND action = 'message.send'",
      [t.tenantId, id],
    )) as { after: Record<string, unknown> }[];
    expect(audit[0]!.after).toEqual({ leadId: t.leadId, kind: "text", chars: 37 });
  });

  it("refuses a free reply after 24 hours, and refuses retrying one", async () => {
    await asAdmin((c) =>
      c.query(
        "UPDATE wa_threads SET last_inbound_at = now() - interval '25 hours' WHERE lead_id = $1",
        [t.leadId],
      ),
    );
    expect(await err(call("inbox.reply", agent, { leadId: t.leadId, text: "Hello again" }))).toBe(
      "validation",
    );
    const [failed] = (await rows(
      "SELECT id FROM messages WHERE lead_id = $1 AND kind = 'text' AND direction = 'out' LIMIT 1",
      [t.leadId],
    )) as { id: string }[];
    await asAdmin((c) =>
      c.query("UPDATE messages SET status = 'failed', failed_at = now() WHERE id = $1", [
        failed!.id,
      ]),
    );
    expect(await err(call("messages.retry", agent, { messageId: failed!.id }))).toBe("validation");
    const chat = await call<ChatData>("inbox.chat", agent, { leadId: t.leadId });
    expect(chat.window.open).toBe(false);
  });

  it("rejects Aadhaar numbers and empty replies", async () => {
    await receiveWaMessages(t.tenantId, [msg(phone, "ok")]);
    expect(
      await err(call("inbox.reply", agent, { leadId: t.leadId, text: "Aadhaar 2345 6789 0123" })),
    ).toBe("validation");
    expect(await err(call("inbox.reply", agent, { leadId: t.leadId, text: "  " }))).toBe(
      "validation",
    );
  });

  it("a template in an open chat shows as its last message", async () => {
    await call("messages.send", agent, { leadId: t.leadId, templateId: t.templateId });
    const th = (await thread(t.leadId))!;
    expect(th.last_direction).toBe("out");
  });
});

describe("done, test messages, merge and erasure", () => {
  it("done hides a chat until the buyer writes again", async () => {
    await call("inbox.done", agent, { leadId: t.leadId, done: true });
    let all = await call<InboxListData>("inbox.list", agent, { filter: "all" });
    expect(all.rows.some((r) => r.leadId === t.leadId)).toBe(false);
    const done = await call<InboxListData>("inbox.list", agent, { filter: "done" });
    expect(done.rows.some((r) => r.leadId === t.leadId)).toBe(true);
    await receiveWaMessages(t.tenantId, [msg(phone, "One more question")]);
    all = await call<InboxListData>("inbox.list", agent, { filter: "all" });
    expect(all.rows.some((r) => r.leadId === t.leadId)).toBe(true);
    const notes = await rows(
      "SELECT 1 FROM notifications WHERE tenant_id = $1 AND kind = 'wa_message' AND lead_id = $2",
      [t.tenantId, t.leadId],
    );
    expect(notes.length).toBeGreaterThan(0);
  });

  it("test messages work outside production, from a lead or a new number", async () => {
    const a = await call<{ leadId: string }>("inbox.simulate", agent, {
      from: "lead",
      leadId: t.leadId,
      text: "Test from buyer",
    });
    expect(a.leadId).toBe(t.leadId);
    const b = await call<{ leadId: string }>("inbox.simulate", owner, {
      from: "new",
      text: "New buyer test",
    });
    expect(b.leadId).not.toBe(t.leadId);
    const [l] = (await rows("SELECT source FROM leads WHERE id = $1", [b.leadId])) as {
      source: string;
    }[];
    expect(l!.source).toBe("whatsapp");
  });

  it("merging leads moves the conversation onto the survivor", async () => {
    const before = (await rows("SELECT count(*)::int AS n FROM messages WHERE lead_id = ANY($1)", [
      [t.leadId, t.leadId2],
    ])) as { n: number }[];
    await call("leads.merge", owner, { survivorId: t.leadId, mergedId: t.leadId2 });
    const after = (await rows("SELECT count(*)::int AS n FROM messages WHERE lead_id = $1", [
      t.leadId,
    ])) as { n: number }[];
    expect(after[0]!.n).toBe(before[0]!.n);
    expect(await thread(t.leadId2)).toBeUndefined();
    expect((await thread(t.leadId))!.unread).toBeGreaterThan(0);
  });

  it("erasure clears the chat preview with the message text", async () => {
    await call("dataRequests.erase", owner, { id: t.erasureRequestId, confirm: "ERASE" });
    expect((await thread(t.leadId))!.preview_enc).toBeNull();
    const left = await rows("SELECT 1 FROM messages WHERE lead_id = $1 AND body_enc IS NOT NULL", [
      t.leadId,
    ]);
    expect(left.length).toBe(0);
  });
});
