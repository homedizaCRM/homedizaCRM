# 0010: WhatsApp and click-to-call per firm, with fake providers outside production

Status: accepted (M4)

## Context

Agents follow up on WhatsApp and by phone. Many roles see masked numbers (`98XXXXXX21`), so the
browser can never hold the number to dial or message. Each firm owns its own WhatsApp Business
number and its own calling line; we must not send one firm's messages through another's account.

## Decision

- **WhatsApp:** Meta WhatsApp Business Cloud API, template messages only (free-form text needs the
  24-hour customer window, which is Phase 2). Per firm, `tenant_settings` stores the phone number ID
  and the access token and app secret envelope-encrypted. The UI never shows them again.
- Templates are stored with their approved body and a `variables` list that maps each `{{n}}` to a
  field (buyer's first name, agent, project, visit date, or typed by the agent). The server fills the
  values; the agent never types the buyer's number.
- Sending needs `lead.update`, a lead in scope and a recorded **WhatsApp consent** (DPDP). Messages
  are queued (`message.send` job, server-written tenantId) and stored with the body and values
  encrypted. Status only moves forward (queued → sending → sent → delivered → read; failed).
- **Calling:** Exotel `Calls/connect` bridge. It rings the agent's own mobile first (stored encrypted
  on the membership), then the buyer, showing the firm's caller ID. Users allowed to see numbers also
  get a plain `tel:` link. Every call, bridged or dialled, ends with a logged outcome; "no answer",
  "busy", "switched off" and "wrong number" do not stop the first-response clock.
- **Status webhooks:** `/api/hooks/wa/<tenantId>.<secret>` and `/api/hooks/tel/<tenantId>.<secret>`,
  the same token scheme as ADR 0009 (blind index in `tenant_settings`, rotatable). WhatsApp also
  checks Meta's `X-Hub-Signature-256` with the firm's app secret.
- **Fakes:** when a firm has not connected a provider, development, test and `demo` use a fake sender
  and dialer (shown as "Test mode"); numbers ending in 0000 fail, to exercise the error path.
  Production without credentials shows "Not set up" and sends nothing.

## Consequences

- No vendor lock-in for the UI: other providers (Gupshup, Knowlarity) can be added behind the same
  `pickSender` / `pickDialer` functions.
- Message text and call notes are personal data and are cleared by the retention job.
- Call recordings are Phase 2 (`calls.recording_key` exists, nullable, unused).
