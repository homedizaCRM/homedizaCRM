# HomedizaCRM: Architecture (Phase 1)

HomedizaCRM is a multi-tenant SaaS CRM for Indian real estate firms. Phase 1 serves **broker firms** first. The data model also covers developers, mandate brokers, rentals and owner listings so Phase 2 does not have to rewrite core tables.

This document describes how the system is built. The rules every change must follow are in [CLAUDE.md](./CLAUDE.md).

---

## 1. Stack

| Concern         | Choice                                                                                                                                                                                    | Why                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Web framework   | Next.js 15 (App Router, server actions, React 19) + TypeScript strict                                                                                                                     | Same stack as homediza.com                                                         |
| Styling         | Tailwind CSS v4 with Homediza tokens as CSS variables, shadcn/ui primitives restyled, lucide-react                                                                                        | Shared look with homediza.com                                                      |
| Font            | Poppins via `next/font/google` (400/500/600/700), `font-feature-settings: "ss01"`                                                                                                         | Site font                                                                          |
| Database        | PostgreSQL 16, Drizzle ORM, checked-in SQL migrations (`drizzle-kit generate`, plus hand-written SQL for RLS, roles and triggers)                                                         | RLS is plain SQL; Drizzle keeps types close to the schema                          |
| Auth            | **Better Auth**: `emailOTP` and `phoneNumber` (OTP) plugins, Drizzle adapter wrapped to encrypt identity PII, database sessions; TOTP is our own (`src/server/auth/mfa.ts`, see ADR 0001) | All three flows built in; sessions in our DB, so devices can be listed and revoked |
| Jobs            | pg-boss in a separate worker process (`pnpm worker`)                                                                                                                                      | No extra infrastructure; jobs share the Postgres transaction model                 |
| Files           | S3 private bucket (MinIO locally), SSE-KMS, presigned URLs that live 60 s                                                                                                                 | Data stays in ap-south-1                                                           |
| Validation      | Zod at every boundary (actions, routes, webhooks, imports, env, job payloads)                                                                                                             |                                                                                    |
| i18n            | next-intl, `messages/en.json` first; `hi` and `gu` added later                                                                                                                            |                                                                                    |
| Tests           | Vitest (unit and DB integration against a real Postgres), Playwright (E2E)                                                                                                                |                                                                                    |
| Quality         | ESLint (flat config, with custom rules below), Prettier, `tsc --noEmit`                                                                                                                   |                                                                                    |
| CI              | GitHub Actions: install, typecheck, lint, migrate, unit, tenant-isolation, E2E, `pnpm audit --audit-level=high`                                                                           |                                                                                    |
| Package manager | pnpm                                                                                                                                                                                      |                                                                                    |
| PWA             | Web app manifest + a small service worker (app-shell cache only, never caches API or PII responses)                                                                                       |                                                                                    |

**Hosting (target):** AWS ap-south-1 (Mumbai). Containers (Dockerfile) on ECS Fargate for `web` and `worker`, RDS PostgreSQL 16 (storage encrypted with KMS, automated encrypted snapshots, PITR), S3 with SSE-KMS, AWS KMS for envelope keys, SES for invite and password-reset email, an Indian DLT-registered SMS provider (optional). All environments use TLS only (ALB with ACM cert, HSTS).

---

## 2. Repository layout

```
.
├── ARCHITECTURE.md  CLAUDE.md  README.md  .env.example
├── docker-compose.yml          # postgres:16, minio, mailpit (dev email inbox)
├── drizzle/                    # generated + hand-written SQL migrations (checked in)
├── docs/
│   ├── breach-response-runbook.md
│   ├── dpdp.md                 # consent, data requests, retention
│   └── decisions/              # short ADRs for anything non-obvious
├── messages/en.json            # all UI strings
├── public/                     # manifest.webmanifest, icons, sw.js
├── scripts/                    # seed, create-db-roles, check-isolation-coverage
├── e2e/                        # Playwright specs
└── src/
    ├── app/
    │   ├── (auth)/             # sign-in, sign-up, password reset, 2FA, accept-invite
    │   ├── (app)/              # authenticated shell: today, leads, inventory, visits, bookings, reports, settings, audit
    │   ├── (public)/s/[token]/ # public read-only share pages (M6)
    │   ├── api/                # route handlers: auth, webhooks/inbound/*, exports, files
    │   └── design/             # /design token and component gallery
    ├── components/
    │   ├── ui/                 # shadcn primitives restyled to Homediza tokens
    │   └── crm/                # StatusChip, PriceText, MaskedPhone, LeadCard, DataTable, CommandK, ...
    ├── server/
    │   ├── db/                 # drizzle client, schema/*, withTenant()
    │   ├── auth/               # better-auth config, session -> RequestContext
    │   ├── policy/             # THE central RBAC module (permissions, roles, scopes)
    │   ├── actions/            # defineAction() wrapper + registry
    │   ├── routes/             # defineRoute() wrapper + registry
    │   ├── crypto/             # envelope encryption, blind indexes, KeyProvider (KMS | local)
    │   ├── audit/              # audit.record()
    │   ├── ratelimit/          # Postgres-backed token buckets
    │   ├── jobs/               # pg-boss queues and handlers
    │   ├── files/              # S3 presign + upload
    │   ├── integrations/       # whatsapp, telephony, portals (99acres, MagicBricks, Housing), meta, google
    │   └── domain/             # leads, contacts, inventory, matching, bookings, invoicing, reports
    ├── lib/                    # pure helpers: format (INR, dates, sq ft), phone (+91), fy, gst
    └── worker.ts               # pg-boss worker entrypoint
```

---

## 3. Multi-tenancy and Row-Level Security

### 3.1 Database roles

Three roles, created by `scripts/create-db-roles.sql` and by the first migration:

| Role             | Attributes                                                       | Used by                                       |
| ---------------- | ---------------------------------------------------------------- | --------------------------------------------- |
| `homediza_owner` | Owns all tables, runs migrations                                 | `pnpm db:migrate` only, never the running app |
| `homediza_app`   | `NOSUPERUSER NOBYPASSRLS NOCREATEROLE`, not table owner          | The web app and worker for all business data  |
| `homediza_auth`  | `NOBYPASSRLS`, only granted access to the global identity tables | Better Auth adapter                           |

Every business table has `tenant_id uuid NOT NULL REFERENCES tenants(id)` and:

```sql
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON leads
  USING      (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
```

If `app.tenant_id` is not set, `current_setting(..., true)` returns NULL and the policy matches no rows. The system **fails closed**.

### 3.2 Global vs tenant tables

- **Global (no RLS, no business data):** `users` (id, display name, created_at; email/phone stored encrypted plus a blind index), `auth_sessions`, `auth_accounts`, `auth_verifications`, `two_factor`, `tenants` (id, slug, name, kind). The app role sees only `tenants` rows for which it holds a membership, through a policy on `app.user_id`.
- **Membership bridge:** `memberships (tenant_id, user_id, role, team_id, status)` has RLS with `tenant_id = app.tenant_id OR user_id = app.user_id`, so a signed-in user can list the firms they belong to (tenant switcher) and nothing else.
- **Everything else is tenant-scoped.**

### 3.3 Request path

```
request -> middleware (CSP nonce, headers, rate limit for auth/public)
        -> defineAction / defineRoute wrapper
             1. resolve Better Auth session (idle timeout check, touch last_active_at)
             2. load membership for active tenant -> RequestContext {tenantId, userId, role, teamIds, permissions, ip, device}
             3. policy.assert(ctx, permission)               // central RBAC
             4. zod.parse(input)
             5. withTenant(ctx, tx => handler(tx, input, ctx))
                  BEGIN;
                  SELECT set_config('app.tenant_id', $tenant, true),
                         set_config('app.user_id',   $user,   true);
                  ... handler queries (RLS applies) ...
                  audit.record(tx, ...)                       // same transaction
                  COMMIT;
```

`set_config(..., true)` is transaction-local, so a pooled connection cannot leak a tenant to the next request. Queries outside `withTenant` cannot see business rows at all.

Background jobs carry `tenantId` in their payload (Zod-validated) and run their handler inside `withTenant` with a system actor.

Public endpoints (inbound webhooks, website form, share pages) resolve the tenant from an opaque per-tenant token or signed share token, never from a client-supplied tenant id.

### 3.4 Tenant isolation test (in CI)

Three layers, all in `src/server/__tests__/isolation/` and run by `pnpm test:isolation`:

1. **Catalogue test:** queries `pg_class` / `pg_policies` and fails if any table with a `tenant_id` column lacks `ENABLE` + `FORCE` RLS and a tenant policy, or if any table in the `public` schema is neither tenant-scoped nor on the explicit global allow-list. Also asserts `homediza_app` has `rolbypassrls = false` and owns no tables.
2. **Raw SQL test:** as `homediza_app` with tenant A set, attempt `SELECT`, `INSERT ... tenant_id = B`, `UPDATE`, `DELETE` on every tenant table; all must affect 0 rows or error.
3. **Route and action test:** every server action and route handler is declared through `defineAction` / `defineRoute`, which adds it to a registry with a sample-input factory. The test seeds tenants A and B, signs in as A's Owner (all permissions), and calls **every registered entry** with B's resource ids. It asserts no B data is returned and no B row changes (row checksums before and after). A coverage check fails CI if any file under `src/app/**/route.ts` or any `"use server"` export is not registered.

---

## 4. Roles and permissions

One module: `src/server/policy/`. Nothing else decides access.

- **System roles:** `owner`, `admin`, `sales_manager`, `sales_agent`, `telecaller`, `accounts`, `channel_partner` (external, limited).
- **Permissions** are strings such as `lead.read`, `lead.read.all`, `lead.update`, `lead.reassign`, `lead.export`, `contact.phone.reveal`, `unit.update`, `booking.create`, `invoice.issue`, `audit.read`, `settings.manage`, `user.invite`, `export.run`.
- **Default matrix** lives in code (`policy/defaults.ts`). Tenants can grant extra permissions per role or per user in `role_grants` (Owner/Admin only, audited). Owner always keeps all permissions.
- **Record scope** for leads, contacts, tasks and visits: `own` (owner_id = me), `team` (owner in my teams), `all`. Agents and telecallers default to `own + team` as the brief says. Channel partners see only leads they registered. The policy module returns a Drizzle `where` fragment (`policy.leadScope(ctx)`) that every list and get query must include.
- **How scope is built (M2):** `own` = `owner_id = me OR created_by = me`; `team` adds leads owned by members of my teams; `all` (`lead.read.all`) = every live lead. Soft-deleted leads are always excluded. Contacts are visible only through a visible lead (`policy.contactScope`). A record outside scope answers _not found_. Duplicate warnings say how many matches are hidden from you, never who.
- **2FA:** parked (ADR 0015). The env switch `MFA_MODE` defaults to `off`: nobody is asked for a code and the 2FA screens are hidden. With `MFA_MODE=on`, Owner and Admin must enrol TOTP before they can reach the app; the context loader enforces it.

---

## 5. Encryption and PII

- **Field-level encryption:** AES-256-GCM with envelope keys. Each tenant has a data key (DEK) stored only in encrypted form (`tenant_keys.wrapped_dek`), wrapped by AWS KMS (`KeyProvider = KmsKeyProvider`). Locally and in CI, `LocalKeyProvider` wraps DEKs with a key from `.env` (never the prod path). Decrypted DEKs are cached in memory for a few minutes.
- **Ciphertext format:** `v1.<keyVersion>.<iv>.<ciphertext>.<tag>` (base64url) stored in `text` columns named `*_enc`. GCM additional data = `tenant_id|table|column` so ciphertext cannot be moved between tenants or fields.
- **Encrypted fields:** phone numbers, emails, PAN, bank account and IFSC, buyer address, document metadata where sensitive. Key rotation: new DEK version, lazy re-encrypt on write plus a background job.
- **Duplicate search:** blind index `HMAC-SHA256(pepper_tenant, normalised value)`, where phone is normalised to E.164 (+91 by default) and email is lowercased and trimmed. Stored as `phone_hash` / `email_hash` with an index. The pepper is derived per tenant from a KMS-protected secret, so hashes do not match across tenants.
- **Aadhaar:** never stored in full. Only `aadhaar_last4` is allowed. Zod schemas reject 12-digit Aadhaar-shaped values in free-text fields and imports; uploaded Aadhaar documents must be masked copies (UI notice).
- **Documents:** S3 with SSE-KMS (per-tenant encryption context), private bucket, object keys `tenant/<tenantId>/...`, uploads go through the server (type sniffed from the bytes, 4 MB cap), and reads use presigned GET URLs that live 60 s, issued by `/api/files/<id>` only after a policy and scope check. Every view or download is audited (ADR 0008).
- **Masking:** the serialiser for contacts returns `98XXXXXX21` unless `contact.phone.reveal` is granted. Click-to-call for masked roles uses the telephony provider's bridge API (server dials agent then buyer), so the full number never reaches the browser. WhatsApp actions go through server-side sends for the same reason.

---

## 6. Audit log

`audit_events` (tenant-scoped, RLS): `id, tenant_id, at, actor_user_id, actor_kind (user|system|webhook), action, entity_type, entity_id, before jsonb, after jsonb, ip, user_agent, device_id, request_id, prev_hash, hash`.

- Append-only: `homediza_app` has `INSERT, SELECT` only, and a trigger raises on `UPDATE`/`DELETE`/`TRUNCATE` for every role except the migration owner. Each row stores a hash of its contents plus the previous row's hash per tenant, so tampering is detectable.
- `before`/`after` store masked values for encrypted fields, never plaintext PII.
- Written by `audit.record()` inside the same transaction as the change. Covers leads, contacts, units, bookings, invoices, users, roles and grants, settings, logins and 2FA events, and **every export**.
- Admin screen `/settings/audit` with filters (actor, entity, action, date range) and diff view.

---

## 7. India DPDP Act 2023

- `consents`: contact_id, purpose (marketing, servicing, whatsapp), source (portal, form, walk-in, import), granted_at, withdrawn_at, notice_version, evidence (raw payload ref).
- `privacy_notices`: versioned notice text per tenant.
- `data_requests` (M9, ADR 0016): kind (access, correction, erasure), channel, status (open, done, rejected), received and due date (30 days), matched contact (found by lead or blind-index hash, never by stored plaintext), details and outcome, recorded and closed by. Access requests produce a downloadable JSON data report; erasure anonymises the contact, withdraws consents, deletes notes, timeline, tasks, files and share links, clears message and call text, removes leads without a booking and keeps booked leads anonymised for GST records. Every step is audited with counts only. Closed requests are deleted by retention after 36 months.
- `tenant_settings.retention`: per-tenant retention periods (closed leads, raw inbound payloads, call recordings, audit log); a nightly pg-boss job enforces them. M4 adds: WhatsApp message text and values are cleared after the raw-payload period, call notes and recording keys after the call-recordings period, and visit pickup addresses 30 days after the visit. M6 adds: share links are deleted 90 days after they expire or are stopped, and go with their lead when it is purged. M7: a lead that has a booking is never purged by retention, because its bookings back GST invoices and receipts the firm must keep (ADR 0013); erasure goes through a data request, which anonymises the contact and keeps the financial rows. M8: custom values live in the `custom` column of the row they describe, so they are deleted with it; the erasure step must also reset `custom` to `{}` on the contact and its leads.
- `docs/breach-response-runbook.md`: detection, triage, 72-hour notification to the Data Protection Board and affected principals, evidence preservation, post-mortem.

---

## 8. Web security

- Better Auth session cookie: `__Secure-hdz.session_token` in production (`hdz.session_token` on http localhost), `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/` (see ADR 0002).
- CSRF: server actions rely on Next's Origin/Host check; route handlers that mutate check `Origin` against an allow-list, and Better Auth's own CSRF checks stay on. Webhooks are exempt but require HMAC signatures or per-tenant secrets.
- Strict CSP with a per-request nonce (middleware), `frame-ancestors 'none'` (except the embeddable form route, which allows the tenant's listed domains), HSTS, `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`.
- Rate limits (Postgres token buckets keyed by IP and identifier): password sign-in and reset (per email and IP), signup, invite accept, public form, webhooks, share pages, exports.
- Idle session timeout (default 30 min, per tenant setting) and absolute lifetime; device list at `/settings/security` with "sign out this device" and "sign out everywhere".
- Secrets only from environment (`.env.example` lists names). Env is parsed by Zod at boot. Gitleaks-style secret scan in CI.

---

## 9. Data model (Phase 1, with Phase 2 room)

All IDs are UUIDv7. Money is stored as `bigint` paise. Areas are `numeric(10,2)` sq ft. Timestamps are `timestamptz` and are displayed in Asia/Kolkata.

**Tenancy and people:** `tenants (kind: broker | mandate_broker | developer)`, `tenant_settings`, `tenant_keys`, `users`, `memberships`, `teams`, `team_members`, `invites`, `role_grants`.

**CRM core:**

- `contacts`: a person (name, phones_enc[], email_enc, hashes, PAN_enc, language, consent link). One contact can have many leads.
- `leads`: an enquiry (contact_id, owner_id, stage_id, source, sub_source, budget_min/max, bhk[], property_types[], purpose `buy|rent|invest`, localities[], possession_timeline, tags[], first_response_due_at / first_responded_at, `pipeline_id`).
- `pipelines (kind: new_sale | resale | rental)` + `pipeline_stages`: custom stages per tenant. Phase 2's separate rental and resale pipelines are more rows, not a new table.
- `lead_projects` (interested projects), `notes`, `attachments` (documents and voice notes, polymorphic `entity_type/entity_id`), `activities` (timeline), `lead_merges` (merge history).
- `inbound_sources` (one per channel endpoint, token encrypted + blind-indexed), `inbound_leads` (encrypted raw payload, channel, status, resulting lead_id), `routing_rules` (match JSON, strategy, assignees, round-robin `cursor` column), `notifications` (in-app, no PII) (M3).
- **Follow-ups (M4):** `tasks` (lead, assignee, kind, priority, due_at, done_at), `site_visits` (lead, project, agent, scheduled_at, status `scheduled|confirmed|done|no_show|cancelled`, pickup with `pickup_address_enc`, interest, rating, feedback; nullable `unit_id` for Phase 2), `message_templates` (name + language unique, body with `{{n}}` placeholders, `variables` jsonb mapping each placeholder to a field), `messages` (template, `body_enc`, `params_enc`, status that only moves forward, provider message id unique, attempts), `calls` (via `bridge|manual`, provider call id unique, status, outcome, duration, note; nullable `recording_key` for Phase 2), `smart_lists` (saved lead filters; `user_id` null = shared with the firm). Tasks, visits, messages and calls reference their lead with a same-tenant composite FK and are visible only through the lead's scope.

**Lead import (M2):** upload (CSV or XLSX, 2 MB, 5,000 rows) → rows stored encrypted in `lead_import_rows` → column mapping (guessed from headers) → preview validates every row, dedupes against the firm and within the file, and shows counts (new, duplicate, invalid) → commit queues the `lead.import` pg-boss job with a server-written `tenantId`. The job claims the import, creates leads in chunks of 100 inside `withTenant`, records consent for every new contact, audits each lead and the summary, and is safe to run twice. Import rows are deleted after 30 days.

**Inventory (M5):** `developers` (a tenant's record of a developer, with nullable `linked_tenant_id` for Phase 2), `projects` (RERA, map pin, address, amenities `text[]`, description, possession date, `archived_at`, nullable `owner_tenant_id`), `towers` (name, total floors, possession date), `units` (`listing_kind: primary | resale | rental`, nullable `project_id` and `tower_id` for resale, unit number, floor, BHK, carpet/super sq ft, facing, `price_paise`, status `available|hold|blocked|booked|sold`, hold fields `hold_until`/`hold_by`/`hold_note`; nullable rental columns for Phase 2), `price_sheets` (base rate, floor rise from a floor, charges jsonb, GST and stamp duty in basis points, `activated_at`), `project_media` (brochures and photos in private storage).

- Floors are not a table: a tower's `total_floors` and each unit's `floor` draw the stacking plan.
- Unit numbers are unique per tower (case-insensitive), and per project for units without a tower. Units reference projects and towers with same-tenant composite FKs.
- **Holds** expire on their own: reads treat an expired hold as available, and the `sla.sweep` job resets them. Only the holder or someone with `inventory.manage` can release one. `inventory.hold` is granted to sales managers and agents.
- **Pricing** (`src/lib/pricing.ts`) is integer paise math shared by the server and the unit card: basic = area × (base rate + floor rise), plus per-sq-ft and fixed charges, GST on the agreement value, stamp duty, rounded to the rupee. The first sheet of a project becomes active; **Reprice units** writes prices to available, held and blocked units only.
- **Bulk upload** (`units.import`, CSV or XLSX, 2 MB, 2,000 rows) validates every row first and saves nothing if any row fails; it upserts by tower + unit number, creates missing towers, never changes booked or sold units' status, and writes one audit entry with the created ids.
- **Media** is served by `/api/inventory/media/[id]` after an `inventory.read` check, with a 60-second presigned URL and an audit entry. `img-src` in the CSP allows the storage origin.

- **Phase 2 hooks:** rental columns on `units` (rent, deposit, maintenance, furnishing, available_from) stay nullable; owners and leases got screens in M11 and developer mandates in M15 at the product owner's request. Shared live inventory was built in M18 as `inventory_shares`, `partner_hold_requests` and `partner_links` (earlier versions of this file listed a `project_shares` table that never existed).

**Matching (M6):** computed on demand, no table. `src/lib/matching.ts` scores a lead against a unit on the criteria the buyer gave (budget 35, BHK 25, locality 20, possession 10, property type 10, normalised to 100; +15 for a project they asked about) and returns reasons with a fit of good, near or off. SQL prefilters candidates (sellable units, budget up to 10 % over, BHK ± 1, at most 600), TypeScript scores them, and results at 50 or more are shown (at most 6 per project, 24 in all). Unit → leads uses the same scorer over open leads inside `leadScope`.

- `share_links` (lead, unit ids 1–12, note, `token_hash`, `expires_at`, `view_count`, `revoked_at`). The URL is `/s/<tenantId>.<secret>`; only a blind index of the token is stored. The public page resolves the tenant from the token, checks the hash under RLS, counts the view and audits it (`share.view`). It shows no buyer details. Photos go through `/api/share/<token>/photo/<id>`, only for projects on that live link, audited, with a 60-second grant.
- WhatsApp share: either `wa.me/?text=` with the link and no phone number (the agent picks the chat), or a firm template with the `share.link` field, sent by the server through the M4 message queue with consent checks.

**Bookings and brokerage (M7):** `bookings` (lead, unit, project, developer, owner, stage `booked|agreement|loan|registered|possession|cancelled`, booked_on, agreement value, `commission_bps` and `commission_paise` frozen at booking), `booking_payments` (the buyer's schedule to the developer: label, due_on, amount, received, mode, reference), `commission_rules` (developer **or** project, rate in basis points up to 20 %, `effective_from`), `invoices` (draft → issued → part_paid → paid, or cancelled; billed party, both GSTINs and state codes, place of supply, SAC 997222, GST rate, taxable/CGST/SGST/IGST/total in paise), `invoice_lines`, `invoice_payments` (amount + TDS), `invoice_counters (tenant_id, fy, last_seq)`.

**Custom fields and reports (M8):** `custom_field_defs` (entity `lead|contact|project|unit|booking`, key `^[a-z][a-z0-9_]{1,39}$` never reused, label, type `text|number|date|select|multiselect|boolean`, up to 30 options, required, position, archived_at; up to 30 active per entity), a `custom jsonb` column (object, under 16 KB) on `leads`, `contacts`, `projects`, `units` and `bookings`, and `saved_reports` (name, entity, spec jsonb, `user_id` null = shared with the firm). Values are validated against the definitions on every write; text values refuse Aadhaar, phone, email and PAN shapes (those belong in the encrypted contact fields). Audits record which fields changed, never their values. Reports (`src/server/domain/reports.ts`) and exports (`src/server/domain/exports.ts`) use the same lead and booking scope as the screens. CSV exports need `export.run` plus `lead.export` or `report.read`, carry a watermark (name, email, time in IST) at the top and bottom, neutralise formula cells, are rate-limited and audited as `export.run`.

- **Commission:** a booking takes the project's latest rule on or before the booking date, else the developer's, unless a rate is typed. `src/lib/invoice.ts` does the paise math (brokerage rounded to the rupee, GST split via `src/lib/gst.ts`, Indian amount in words) for the server, the screens and the PDF.
- **Booking side effects:** the unit moves to `booked` (only from available or hold), registered/possession mark it `sold`, cancel sets it back to `available`; the lead moves to the pipeline's first Won stage. Cancel is refused while issued invoices exist and deletes drafts.
- **Invoice numbers:** `PFX/2026-27/0001` (prefix 1–3 characters from firm settings, at most 16 characters as GST rules require). Issuing inserts the FY counter row if missing, locks it `FOR UPDATE`, takes `last_seq + 1`, and a partial unique index on (tenant, fy, seq) backs it up. The app role has no DELETE on counters. Issuing a GST invoice needs the firm GSTIN. Drafts can't bill more than the brokerage left.
- **Scope:** `policy.bookingScope()`: `booking.manage` sees every booking; others (agents with `booking.read`) see bookings they own, widened like leads by team and `lead.read.all`. Invoice staff (`invoice.read`) see every invoice; others only invoices of bookings in scope.
- **PDF:** `/api/invoices/[id]/pdf` (`defineRoute`, audited `invoice.pdf`) renders A4 with pdf-lib and embedded Poppins (OFL, ships the ₹ glyph). Drafts and cancelled invoices are watermarked.
- **Reminders:** `bookingNudges()` runs with the SLA sweep (worker) and nightly (Vercel Cron): `payment_due` to the booking owner for payments due by tomorrow (once a day), `invoice_overdue` to whoever raised an overdue invoice (once a week).

**Custom fields and reports (M8):** `custom_field_defs (entity, key, type, options, required)`, values in a `custom jsonb` column on each entity, validated by a Zod schema built from the definitions. `saved_reports` (filter/group/measure spec).

---

## 10. Integrations (provider interfaces with dev stubs)

Each integration sits behind an interface in `src/server/integrations/*` with a real adapter and a `Fake*` adapter used in dev and tests:

- **Sign-in:** email and password (ADR 0007); TOTP 2FA for Owner/Admin is parked behind `MFA_MODE` (ADR 0015). **Email** (invites, password resets) via SES; SMS via an Indian DLT-registered provider (MSG91 assumed) only where needed. In dev, emails go to Mailpit and SMS is logged.
- **Portals (M3):** 99acres, MagicBricks and Housing.com mostly do not offer open lead APIs to every account, so there are two paths: a per-tenant webhook URL (when the account has push or API access), and **lead-notification email parsing** (forward to a per-tenant inbound address, received by SES inbound, stored to S3, then a job parses it with per-portal parsers that have fixture tests). Raw payloads are always stored.
- **Meta lead ads:** Graph API webhook (signature verified) and lead fetch. **Google Ads lead forms:** webhook with a per-tenant key.
- **Missed call:** generic webhook (Exotel/Knowlarity-style payload).
- **WhatsApp Business Cloud API (M4):** template sends via the `message.send` pg-boss job (claim `queued → sending`, up to 3 attempts); the status webhook `/api/hooks/wa/<tenantId>.<secret>` (HMAC `X-Hub-Signature-256` with the firm's app secret) updates `messages.status` (sent, delivered, read, failed). Credentials are per firm in `tenant_settings`, encrypted, write-only in the UI. Without them, development, test and demo use a fake sender. See ADR 0010.
- **Telephony click-to-call (M4):** Exotel `Calls/connect` bridge rings the agent's own number (`memberships.phone_enc`) and then the buyer, so masked users never see the number; status arrives at `/api/hooks/tel/<tenantId>.<secret>`. A `tel:` link is used only for roles allowed to see the number. Fake dialer outside production.

---

### 10.1 Inbound flow (M3)

`POST /api/in/<token>` (`defineRoute`, public, rate-limited per IP and per source). The token is
`<tenantId>.<secret>`: the prefix picks the tenant, then the secret's blind index is looked up inside
`withTenant`, so tenant_id never comes from the payload. Channel checks: Meta `X-Hub-Signature-256`
with the app secret, Google `google_key`, a honeypot on web forms. The raw body is stored encrypted in
`inbound_leads` and processed inline after the response (`after()`) and by the `inbound.process` job.
Processing: parse → validate → dedupe by phone/email hash (an open lead gets a `re_enquiry` activity)
→ create the contact with consent → route (sticky owner → first matching rule → fallback owner) →
set `first_response_due_at` in working minutes (IST workday from tenant settings) → audit, notify.
`sla.sweep` (every 5 min in the worker, nightly via Vercel Cron, and lazily on notification polls)
marks breaches and notifies the owner and managers. See ADR 0009.

## 11. UI system

Tokens from homediza.com are defined once in `src/app/globals.css` as CSS variables and exposed to Tailwind (`@theme`). Full list in CLAUDE.md §Design. Glass utilities (`glass-shine`, `glass-inset`, `glass-green`, `glass-dark`) are Tailwind component classes. Long tables use solid surfaces (no blur).

Shell: `glass-dark` sidebar with mint active state, ivory content, top bar with Ctrl+K command palette (leads, units, projects, searched through a tenant-scoped server action), and a mobile bottom nav (Today, Leads, Inventory, Visits, More). Lists are tables on desktop and cards on mobile. Lead detail has a sticky header, tabs (Details, Activity, Matches, Documents) and a right rail for the next task.

`/design` shows every token and component; it is part of M1's review.

Formatting helpers (`src/lib/format`): `formatINR(paise)` gives ₹96 L, ₹1.85 Cr, ₹4,938; `formatPriceRange` gives "₹1.85 – 2.72 Cr"; `formatPerSqft` gives "₹5,993 / sq ft"; `formatDate` gives "18 Dec 2026" in Asia/Kolkata; `fyOf(date)` gives "2026-27"; `maskPhone` gives "98XXXXXX21".

---

**Speed (December 2026).** Every page needs the user, firm and permissions first; that context is one query in one transaction (`loadTenantContext`). Pages fetch independent data with `Promise.all`; each query keeps its own tenant-bound transaction, so RLS is unchanged. `src/app/(app)/loading.tsx` shows a skeleton at once and lets links prefetch. The browser keeps a screen for 30 s (`staleTimes.dynamic`); `defineAction` calls `revalidatePath("/", "layout")` after every successful change (not for `readOnly` actions such as search), which clears that cache and returns the refreshed screen in the same response. Firm switch and sign-out are full page loads, so nothing crosses firms. On touch devices `glass-shine` drops its backdrop blur (slightly more opaque instead) because blur made scrolling stutter. `GET /api/health/db` reports database round-trip time (rate-limited, no data): server and database must stay in the same region (Vercel `bom1`, Supabase Mumbai, about 2 ms).

**Phase 1 gaps (December 2026).** Bookings start `tentative` (unit on an open-ended hold for the booking owner, lead not yet won, left out of KPIs via `confirmedBooking()`) or confirmed (`booked`); the unit follows the stage (hold → booked → sold) and confirming fails if someone else took the unit. Bookings carry agreement and possession dates and a home loan (lender name, amount, status; no account numbers). Files for payment receipts (`entity_type = 'booking_payment'`) and for custom fields of type `file` (`attachments.field_key`) share `domain/files.ts` (size and sniffed-type checks, encrypted file name, tenant-prefixed key) and open through their own routes after the record's scope check, audited, as 60-second grants. A field's value is the attachment id and only the upload and remove actions change it. `staleNudges` adds daily reminders for tentative bookings and visits left without an outcome for 3 days.

**Rentals and owners (M11).** A property owner is a `contacts` row with `owner_since` set, so phone and email stay encrypted and blind-indexed, consent is recorded and DPDP requests find them. Owners have their own visibility rule (`policy.ownerContactScope`, permission `owner.read`, firm-wide); `contactScope` is not widened, so owner access never opens lead flows. Listings are `units` with `listing_kind` `rental` or `resale` and `owner_id` (same-tenant FK); rentals carry rent, deposit, maintenance, furnishing and `available_from`, and use the `rented` status. Saving or re-statusing a listing needs `inventory.manage`, or `owner.manage` for non-primary homes (`policy.canSaveListing`). Matching treats a lead with purpose `rent` as a tenant: rentals only, compared on monthly rent and on `available_from` against the move-in timeline; buyers and investors never see rentals. `leases` (FORCE RLS, same-tenant FKs to unit, owner and lead with `ON DELETE RESTRICT`, one active lease per unit by partial unique index) snapshot rent, deposit, term, lock-in, notice, yearly increase and brokerage from both sides. Signing marks the unit `rented` and the tenant's lead won; renewing closes the lease as `renewed` and starts the next term the day after; ending puts the unit back to `available`. `leaseNudges` notifies the closing agent 60 days before the end and once after it. The tenant's name on a lease shows only inside lead scope. Retention deletes leases over for longer than the closed-lead period before purging leads and owners; erasure clears lease notes and keeps the figures.

**Rental money (M12).** Lease brokerage is billed through the existing `invoices` table: `lease_id` (same-tenant FK, `ON DELETE RESTRICT`) and `lease_side` (`owner` or `tenant`), with a CHECK that a lease invoice has a side and no booking. `invoices.createForLease` (`invoice.manage`) drafts an 18 % GST invoice made out to that side for the agreed brokerage still unbilled; saving a draft refuses to go past that cap. The billed name is the owner's or tenant's contact name, so `invoice.manage` holders see the tenant's name on that invoice even outside lead scope. The `accounts` role now holds `owner.read` by default, so it sees owners and the Leases tab. Leases carry `rent_reminders`, `rent_due_day` (1–28) and `rent_nudged_on`; `leaseNudges` sends one `rent_due` notification a month from the due day (not in the first month). `GET /api/leases/[id]/pdf` (`owner.read`, rate-limited, audited as `lease.pdf`) renders a one-page lease summary with pdf-lib; it states that the signed leave and licence agreement is the legal document. Retention keeps a lease that has an invoice.

**Tower map (M13).** No new tables: the M5 stacking plan became the tower map. Filters (BHK, facing, budget, available only) run in the browser on data the project page already has. "Fit a lead" calls `plan.leadFit` (read-only action, `inventory.read` plus `lead.read`; the lead must pass `leadVisible`, so another user's or another firm's lead is not found). It scores the project's free flats with the M6 scorer (`fitForProject`) and returns only the lead's name, the scores and, for roles with `lead.update`, the share dialog's template and WhatsApp state; no phone or email. Selected flats are shared through the existing `shares.create`. "Book this flat" links to `/bookings?unit=<id>`, which opens the booking form with the unit filled in (`booking.manage`). Hold time left is drawn from a minute clock (`useSyncExternalStore`, none on the server), and the map calls `router.refresh()` every 30 s while visible and no dialog is open. `GET /api/towers/[id]/availability` (`inventory.read`, rate-limited, audited as `tower.availability_pdf`) renders the tower floor by floor with pdf-lib; it holds no personal data and names who downloaded it and when.

**Failed-message alerts (M14).** No new table; migration 0026 adds the `message_failed` notification kind. `failReason()` (`src/lib/followup-options.ts`) maps the stored provider error (code and title only, never the recipient) to a reason key such as `not_on_whatsapp`, `window`, `template`, `rate_limit` or `auth`, worded in `followups.whatsapp.failReasons`. When `processMessage` gives up (no more automatic retries) or a delivery receipt reports `failed`, `notifyFailed` notifies the sender and the lead's owner with `{ messageId, reason }`. `followups.myDay` lists failures from the last 7 days under `leadVisible` (own leads for agents, the team's for managers). `messages.retry` (`lead.update`, rate-limited) needs the lead in scope and a failed status, repeats the send checks (mobile number, not anonymised, WhatsApp consent not withdrawn), requeues the same row, adds a timeline entry that does not count as a first response, and is audited as `message.retry`.

**Developer mandates (M15).** Migration 0027 adds `mandates` (tenant-scoped, ENABLE + FORCE RLS, same-tenant FKs to developers and projects, a CHECK on dates, targets and that `commission_slabs` is a JSON array) and `units.mandate_id` (same-tenant FK, ON DELETE SET NULL: deleting a mandate frees its block). Migration 0028 adds the `mandate_ending` and `mandate_ended` notification kinds. Permissions `mandate.read` (Owner, Admin, Sales Manager, Accounts) and `mandate.manage` (Owner, Admin). `src/server/domain/mandates.ts` validates terms (first slab at unit 1, up to 10 slabs, rates up to 20 %), refuses overlapping mandates on one project, keeps the block to the project's own primary units and out of other blocks, and audits `mandate.create`, `mandate.update`, `mandate.delete` and `mandate.units`. Progress counts the firm's non-cancelled bookings of the project booked within the mandate dates. `resolveCommissionBps` first asks `mandateRateFor`: when a mandate with slabs covers the booking date, the default rate is the slab for the next unit sold; otherwise the commission rules apply as before. `mandateNudges` (nightly and worker) notifies `mandate.manage` holders and the creator once 30 days before the end and once after it; changing the end date re-arms both. The mandate page lists counted bookings without buyer names, since `mandate.read` grants no lead access. No personal data is stored on a mandate.

**Workflow builder (M16).** Migration 0029 adds `workflows` (name, `enabled` default off, `trigger`, `conditions` jsonb, up to 10 `steps` jsonb, `stop_when_closed`) and `workflow_runs` (lead id, next step, `next_at`, a `log` of step outcomes with reason keys only, `stop_reason`); both tenant-scoped with ENABLE + FORCE RLS, tenant FKs, same-tenant FKs to the workflow and the lead (ON DELETE CASCADE), CHECK constraints on shape, a partial unique index so a lead has one waiting run per workflow, and the `workflow` notification kind. Permission `workflow.manage` (Owner, Admin). Triggers come from the timeline: `addActivity` maps `created`/`inbound` to `lead_created`, `stage_changed`, and visit `done`/`no_show`; `createBooking` starts `booking_created`. Imports start nothing. `startWorkflows` only inserts runs inside the triggering transaction, so a rolled-back change starts nothing. `runDueWorkflows` (worker every 5 minutes, nightly, lazily from the bell at most once a minute, and right after a request when a step is due at once) claims due runs with `FOR UPDATE SKIP LOCKED` and runs each in a savepoint, as the firm's system actor: a task for the lead's owner (else the rule's author), a WhatsApp template through `queueMessageForLead` (the same number and consent checks as a person's send; it does not stop the first-response clock), or a notification to the owner or to managers. Runs stop when the rule is switched off or deleted, the lead is deleted, or (by default) the lead is won or lost. Rule changes are audited as `workflow.create`, `workflow.update`, `workflow.enable`, `workflow.disable`, `workflow.delete`; tasks and messages a run creates are audited as usual. The retention sweep removes finished runs after 90 days. Also fixed: the invoice list and the bookings dashboard computed "settled" with an unqualified column in a correlated subquery (always ₹0); both now name `"invoices"."id"`.

**Workflow add-ons (M17).** Migrations 0030–0031 add three triggers that no click fires (`lead_idle`, `task_overdue`, `payment_due`), `workflows.enabled_at` (stamped when a rule is switched on), and on `workflow_runs` a `subject_id` (the task, the instalment, or for a quiet lead the lead itself) and a `test` flag; the one-waiting-run index now ignores test runs. `runDueWorkflows` first calls `startSweepWorkflows`, which finds cases for each enabled sweep rule: open leads whose `last_activity_at` is `idleDays` old, open tasks `overdueHours` past due, and unpaid buyer instalments (not cancelled) within `dueInDays` of their due date in IST. Only moments after `enabled_at` count, so switching a rule on never replays old cases; each case starts a rule once (a `NOT EXISTS` on `subject_id`; for quiet leads, no run since the last activity), and at most 200 runs start per pass. Before each step a sweep run stops when its task is done (`task_done`), its instalment is paid or the booking cancelled (`paid`), or a person or the buyer touched the quiet lead (`lead_touched`). Instalment runs go on after the lead is won. Two new steps: `assign` (an active member with `lead.update`, checked when saved and again when run; fresh first-response clock if unanswered; `lead_assigned` notification; audited `lead.reassign`) and `stage` (same pipeline only; sets `closed_at` by category; audited `lead.stage_change`). Both write timeline entries marked `automated`, which `addActivity` never turns into triggers, so rules cannot loop. `workflows.test` (Owner and Admin, rate-limited) runs every step of a rule at once on one lead in the caller's lead scope, also while the rule is off, keeps the run with `test = true` and is audited as `workflow.test`.

**Shared live inventory (M18).** Migration 0032 adds three firm tables, all with ENABLE + FORCE RLS, tenant FKs and same-firm composite FKs. `inventory_shares` is a live link on one project for one named partner: the token is `<tenantId>.<32 random chars>`, stored only as a blind index (`token_hash`, unique per firm) and an encrypted copy (`token_enc`, so the firm can copy the link again); `show_prices`, `allow_holds`, `expires_at` (30–365 days), `revoked_at` and a view counter. The public page `/live/<token>` (`live.open`, rate-limited by IP, `noindex`, `no-referrer`) takes the firm from the token and trusts it only after finding the blind index inside that firm under its RLS, like the M6 share pages; it returns each primary-listing unit with a partner status (available, on hold, booked, not offered), prices only when allowed, and never holder ids, hold notes, lead data or other projects. Views are counted and audited at most once an hour. `partner_links` holds links another firm sent (encrypted token, blind index, label; Owner and Admin add or remove them, people with `inventory.hold` open them; your own firm's links and duplicates are refused). Opening one and asking for a hold (`partnerLinks.requestHold`) first reads the requester in their own firm, then runs one transaction inside the sharing firm, which the token names and the blind index confirms, never a client-sent id: it checks holds are allowed, the unit is in the shared project and available, and at most 20 requests wait per link; it inserts a `partner_hold_requests` row (one pending request per unit and link), notifies members with `inventory.share` (`hold_request`) and audits `hold_request.create`; the requesting firm audits `partner_hold.request`. `holdRequests.decide` locks the row; approving runs the normal `holdUnit` with the agreed hours. Switching a link off declines its waiting requests. The retention sweep deletes answered requests after 180 days and links a year after they end. New permission `inventory.share` (Owner and Admin by default).

**Channel partner portal (M19).** Migration 0033 adds `channel_partner_profiles` (per partner member: business name, RERA agent number, payout rate in basis points, at most 5 %), `channel_partner_registrations` (one per lead a partner registered: the buyer's contact, `registered_at`, `protected_until`, release) and `channel_partner_payouts` (one per booking: rate and amount snapshot, `due` → `paid` with date and UTR, or `cancelled`), all with ENABLE + FORCE RLS, tenant FKs, same-firm composite FKs (payouts RESTRICT their booking and registration; a registration's contact has no cascade, and lead merges move registrations to the surviving contact first) and CHECKs; plus `tenant_settings.partner_protection_days` (30/60/90/180, default 90). `leads.register` (unchanged refusal of existing buyers, without naming who has them) now also writes the registration. `createBooking` (confirmed) and confirming a tentative booking call `payoutForBooking`: the first unreleased registration of the same contact that was live on the booking date in IST wins, so a later direct enquiry still counts; `updateBooking` reprices a due payout and `cancelBooking` cancels it (a paid one stays). New permissions `channel.manage` (Owner, Admin: profiles, protection days, release and extend, change a due rate) and `channel.payout` (Owner, Admin, Accounts: payout list and Mark paid, firm-wide like invoices). `channelPortal.home` (permission `channel.lead.register`) shows a partner only their own registrations, through `leadScope`, and their own payouts; it never shows other partners, the firm's notes or the agreement value. The lead page note (`channelRegistrations.forLead`) is for staff who can update leads. The new tables hold ids, amounts and the partner's business details, no buyer PII; registrations go with their lead when retention deletes it. Every change is audited (`channel_partner.*`, `channel_registration.*`, `channel_payout.*`), and the partner gets a `partner_payout` bell alert.

**Billing (M10).** A firm's plan is read in the same context query as its membership, so `ctx.billing` costs no extra trip. When it says read-only, the action and route wrappers refuse every change except paying, cancelling, DPDP requests, marking notifications read and deactivating members; reads, exports and downloads keep working. Details and the platform view's design: ADR 0017.

---

## 12. Milestone plan

Each milestone ends with: migrations and seed updated, unit + E2E + isolation tests green, audit entries for new actions, zero type or lint errors, README updated, a commit, and a stop for review.

| #       | Scope                     | Key deliverables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M1**  | Foundation                | pnpm Next app, Tailwind tokens, `/design`; docker-compose (Postgres 16, MinIO, Mailpit); DB roles, RLS, `withTenant`; Better Auth (email OTP, phone OTP, TOTP, required for Owner/Admin); tenant signup, invites, memberships, teams; policy module + default matrix + grants UI; crypto module + blind index; audit log + admin viewer; rate limiting; CSP/headers; idle timeout + device list; app shell (sidebar, top bar, Ctrl+K stub, mobile nav), settings pages; i18n wiring; PWA manifest; seed: "Sabarmati Realty" Ahmedabad broker with users for every role, projects in Motera, Koteshwar and Chandkheda; isolation test suite; CI workflow; DPDP tables + runbook. |
| **M2**  | Leads and contacts        | Lead/contact CRUD, custom pipeline stages, tags, notes, voice notes and documents (S3), duplicate detection by phone/email hash with merge, reassign + bulk reassign, CSV/XLSX import with column mapping and a dedupe preview (pg-boss job), masked phones, lead list (table/cards) and lead detail layout.                                                                                                                                                                                                                                                                                                                                                                    |
| **M3**  | Capture and routing       | Inbound endpoints and email parsers for 99acres, MagicBricks and Housing.com; Meta, Google, website embed form, missed call, walk-in; raw payload storage; routing rules (round robin, project, source, locality, sticky owner); first-response SLA timer + breach alerts.                                                                                                                                                                                                                                                                                                                                                                                                      |
| **M4**  | Follow-ups and visits     | Tasks, smart lists, site visit scheduling with pickup, WhatsApp Cloud API templates + delivery status, click-to-call + outcomes, "My day" agenda.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **M5**  | Inventory                 | Developers, projects (RERA, map pin, amenities, brochures, price sheet), towers, floors, units, resale units, Excel bulk unit upload.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **M6**  | Matching                  | Lead→units and unit→leads ranking with reasons; expiring public share page in Homediza style; WhatsApp share.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **M7**  | Bookings and brokerage    | Bookings with stages, receipts, daily nudges; commission rules, GST invoices (CGST/SGST/IGST), FY numbering, PDF, payment tracking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **M8**  | Reports and custom fields | Custom fields on five record types; dashboard, report builder, saved reports; watermarked, rate-limited, audited CSV exports.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **M9**  | Privacy and phone fixes   | DPDP data requests (access report, correction, erasure that keeps booked leads anonymised; ADR 0016); quick-add lead, folded filters and next-step-first lead detail on phones.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **M10** | Billing                   | Per-firm `subscriptions` and `billing_invoices` under RLS; ₹499/user/month + 18% GST, 14-day trial, 7-day grace then read-only (enforced in `defineAction`/`defineRoute`), stub and Razorpay providers, signed webhook bound to the firm, Homediza GST invoice PDF, nightly sweep (renewal, reminders), platform view with signed firm tokens (ADR 0017).                                                                                                                                                                                                                                                                                                                       |
| **M11** | Rentals and owners        | Owners as encrypted contacts with consent; rental and resale listings; rent enquiries matched on monthly rent; `leases` with renewal, move-out and nudges; Leases tab; isolation, retention, access and erasure cover leases.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **M12** | Rental money              | Lease brokerage GST invoices from either side, capped at the agreed amount; Accounts sees owners and leases; monthly rent-due reminders; lease summary PDF; isolation and tests cover the new route and actions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **M13** | Tower map                 | Map filters, fit a lead with scores, all towers side by side, select and share flats, book from a flat, hold time left, auto refresh, availability chart PDF.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **M14** | Failed-message alerts     | Plain reasons for failed WhatsApp messages, bell alerts to sender and lead owner, a Today card in lead scope, and an audited Retry that repeats the consent checks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **M15** | Developer mandates        | Mandates per project with dates, exclusivity, targets and progress bars, commission slabs used as the default booking rate, a unit block, and ending reminders.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **M16** | Workflow builder          | Rules on lead events (new lead, stage change, site visit done or missed, booking) with waits and steps: tasks, consent-checked WhatsApp templates, reminders; starter rules, on/off, run history.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **M17** | Workflow add-ons          | Sweep triggers (lead gone quiet, task overdue, instalment due) that start once per case and only after switch-on; hand-over and stage-move steps that never retrigger; test a rule on one lead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **M18** | Shared live inventory     | Secret live links per project for partner firms (status, optional prices, never holders or notes), view counts, hold requests the sharing firm approves or declines, partner links in Inventory.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **M19** | Channel partner portal    | Partner profiles and payout rates, buyer protection window, payouts on bookings (repriced, cancelled, paid by Accounts), partner home with buyers and payouts, release and extend on the lead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

---

## 13. Assumptions and open questions

1. **Auth library:** Better Auth (not Auth.js), because it has email OTP, phone OTP and a session list built in. TOTP is our own because its two-factor plugin does not gate OTP sign-ins (ADR 0001).
2. **Providers:** SES (email), MSG91 (SMS, DLT), Exotel (click-to-call, missed call), Meta WhatsApp Cloud API. All sit behind interfaces, so they can be swapped.
3. **Hosting:** AWS ECS Fargate + RDS + S3 + KMS in ap-south-1. Deployment IaC is not in Phase 1 scope; the repo ships a Dockerfile and documented env vars.
4. **Portal access:** email parsing is the default; webhook adapters are added where the firm's account provides one. Parsers are built from sample emails. **Real samples from your accounts would improve accuracy.**
5. **Sample tenant name:** "Sabarmati Realty" (fictional), Ahmedabad.
