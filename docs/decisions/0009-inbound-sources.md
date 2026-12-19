# 0009: Inbound lead sources with per-source tokens

Status: accepted (M3)

## Context

Leads arrive from websites, Google Ads lead forms, Meta lead ads, portal notification emails
(99acres, MagicBricks, Housing.com), missed-call numbers and tools like Zapier. Each of these can only
call a URL; none can sign in. The tenant must never come from the payload.

## Decision

- Each source has its own URL `/api/in/<tenantId>.<secret>`. The secret is 24 random bytes
  (base64url). We store its blind index (`token_hash`, unique) for lookup and the token itself
  envelope-encrypted (`token_enc`) so an admin can copy the URL again. Rotating replaces both.
- The route takes the tenant from the prefix, opens `withTenant`, and finds the source by the blind
  index. A wrong or inactive token is a plain 404. No SECURITY DEFINER lookup is needed.
- Per-channel proof on top of the token: Meta signature (`X-Hub-Signature-256`, app secret stored
  encrypted, write-only in the UI) and the GET verify handshake; Google's `google_key` must equal the
  secret; web forms carry a honeypot and a consent checkbox.
- Raw payloads are stored encrypted in `inbound_leads` and deleted after the tenant's
  `rawInboundPayloadMonths`. Provider ids (`external_id`) make retries idempotent.
- Portal emails: no portal offers an open lead API to every account, so a source of type
  `portal_email` accepts the email (raw MIME, text or JSON from a forwarding service such as SES
  inbound, CloudMailin or a Gmail filter) and per-portal parsers extract the lead.
- Leads created from a source record consent with source `form`, `portal` or `call` and the purposes the payload states; web forms and
  the hosted enquiry page `/f/<token>` require the consent tick.

## Consequences

Anyone with a source URL can post leads for that firm, limited by rate limits (120/min per IP, 2000/h
per source) and validation; rotation revokes a leaked URL. Meta needs the firm's own Meta app.
