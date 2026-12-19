# CLAUDE.md: HomedizaCRM project rules

Read this file and [ARCHITECTURE.md](./ARCHITECTURE.md) before every change. These rules are not optional. If a task seems to need breaking one, stop and ask.

## Scope

- Build only the phase and milestone you were asked for. Phase 2 items (shared live inventory, mandate tools, rentals and owner listings, tower map, workflow builder, failed-message alerts) get **tables and nullable columns only**, no screens or logic.
- Work milestone by milestone. At the end of each one: migrations and seed updated, unit + E2E + tenant isolation tests pass, audit entries exist for new actions, `pnpm typecheck` and `pnpm lint` are clean, README updated, commit, then **stop** and give a short summary with what to click.

## Commands

```
pnpm dev               # Next dev server
pnpm worker            # pg-boss worker
pnpm db:up             # docker compose up (postgres, minio, mailpit)
pnpm db:generate       # drizzle-kit generate (then add RLS SQL by hand)
pnpm db:migrate        # runs as homediza_owner
pnpm db:seed           # sample Ahmedabad broker firm
pnpm typecheck  pnpm lint  pnpm test  pnpm test:isolation  pnpm e2e
```

## Security rules (non-negotiable)

### 1. Tenant isolation

- Every business table has `tenant_id uuid NOT NULL`, `ENABLE` **and** `FORCE ROW LEVEL SECURITY`, and a `tenant_isolation` policy on `app_current_tenant()` (`current_setting('app.tenant_id', true)`, fails closed when unset) with both `USING` and `WITH CHECK`. Declare the policy with `tenantIsolation()` in the Drizzle schema; add `FORCE`, the tenant FK and grants to `homediza_app` in a hand-written migration in the same milestone.
- The app connects as `homediza_app` (NOBYPASSRLS, owns no tables). Never connect the app as the owner or a superuser. Never add `BYPASSRLS`, `SECURITY DEFINER` functions that read business tables, or policies that use `true`.
- All business queries run inside `withTenant(ctx, tx => ...)`. Never use the root `db` handle for business tables. Never take `tenant_id` from client input; it comes from the session membership or from a server-verified token (webhook secret, share token).
- Every server action uses `defineAction` and every route handler uses `defineRoute`, so it is registered for the isolation test. A new table must be added to the isolation test fixtures. `pnpm test:isolation` runs in CI and must stay green.

### 2. Access control

- Roles: `owner`, `admin`, `sales_manager`, `sales_agent`, `telecaller`, `accounts`, `channel_partner`. Every role holds `app.access`; it cannot be removed in Settings → Roles.
- After sign-in, 2FA, sign-out or switching firm, navigate with `hardNavigate()` so no client cache from the previous session or firm survives.
- **All** permission decisions go through `src/server/policy`. No `if (role === 'admin')` anywhere else. Every action and route declares its permission; the wrapper enforces it server-side. UI hiding is a convenience, not a control.
- Lists and lookups of leads, contacts, tasks and visits must apply `policy.leadScope(ctx)` (own + team by default; `lead.read.all` widens it). Fetching a record outside scope returns not found.
- TOTP 2FA is **parked** by the product owner (ADR 0015): `MFA_MODE=off` (default) skips it for everyone. Keep the code working; with `MFA_MODE=on`, Owner and Admin must have TOTP enrolled before reaching the app. Do not delete the 2FA code.

### 3. Encryption and PII

- Phone, email, PAN, bank details and sensitive document metadata are stored only as AES-256-GCM envelope-encrypted `*_enc` columns via `src/server/crypto`. Never store or log them in plaintext; never put them in URLs, job names, audit diffs or error messages.
- Duplicate search uses the blind-index columns (`phone_hash`, `email_hash`) from `crypto.blindIndex()`. Normalise phones to E.164 (+91 default) first.
- **Never store a full Aadhaar number.** Only `aadhaar_last4`. Reject 12-digit Aadhaar-shaped values in Zod schemas for free text and imports.
- Files go to a private S3 bucket with SSE-KMS under `tenant/<tenantId>/...`; access only via presigned URLs (60 s), issued after a policy check, and audited.

### 4. Audit

- Every create, update, delete, reassign, merge, login, role or grant change, settings change and **export** calls `audit.record()` in the same transaction. Diffs hold masked values for PII.
- `audit_events` is append-only. Never write code or migrations that update or delete it.

### 5. DPDP

- Every contact has consent records (source, purpose, timestamp, notice version). Inbound and import flows must record consent.
- Access, correction and erasure requests go through `data_requests`. Erasure anonymises; it is audited.
- Respect per-tenant retention settings; never add a table holding personal data without adding it to the retention job.

### 6. Masking and exports

- Phones display as `98XXXXXX21` unless the user has `contact.phone.reveal`. Masking happens on the server in the serialiser; the full number must not reach the browser. Click-to-call and WhatsApp for masked users go through server-side provider calls.
- Exports need `export.run` plus the entity permission, are rate-limited, carry a watermark (user name, email, timestamp IST) and are audited.

### 7. Web security

- Cookies: `__Secure-` prefix in production (Better Auth; ADR 0002), Secure, HttpOnly, SameSite=Lax, Path=/. Mutating route handlers check Origin. Webhooks verify signatures or per-tenant secrets.
- Strict CSP with nonce, no `unsafe-inline` scripts, no `unsafe-eval` in production. Keep the security headers in middleware.
- Rate-limit auth, public forms, webhooks, share pages and exports.
- Idle session timeout and the device list with remote logout must keep working.
- **No secrets in the repo.** Only `.env.example` with placeholder values. Env is parsed by Zod at startup. `APP_ENV` is required. `demo` (public, fictional data only), `staging` and `production` need https and a verified database CA (`DATABASE_CA_CERT`); `staging` and `production` also refuse local keys and console email/SMS providers. Migrations never run from Vercel: use `pnpm deploy:db` as the owner role.
- Background jobs carry a server-written `tenantId`, are validated with Zod and run inside `withTenant()` in the worker (`pnpm worker`).

### General

- Zod at every boundary: actions, routes, webhooks, job payloads, imports, env.
- TypeScript strict; no `any` (use `unknown` and narrow); no `@ts-ignore`.
- Never disable a test, an RLS policy or a lint rule to get green.
- Dependencies: prefer well-maintained packages; `pnpm audit --audit-level=high` must pass.

## India defaults

- Money is stored as `bigint` paise. Display with `src/lib/format`: `₹96 L`, `₹1.85 Cr`, `₹4,938 / sq ft`, ranges as `₹1.85 – 2.72 Cr`. Never format money by hand.
- Phones are +91 by default, stored E.164. Areas in sq ft. Dates are displayed as `18 Dec 2026` in `Asia/Kolkata`. Financial year runs Apr–Mar (`2026-27`).
- GST: CGST + SGST within the same state, IGST across states. RERA number is on projects.
- Every user-visible string goes through next-intl (`messages/en.json`). No hard-coded UI text in components.

## Design rules (match homediza.com)

Tokens live once in `src/app/globals.css` (CSS variables + Tailwind `@theme`). Do not introduce new colours, radii or shadows outside them.

- **Font:** Poppins via `next/font` (400, 500, 600, 700), `font-feature-settings: "ss01"`, antialiased; headings `tracking-tight`.
- **Brand green:** 50 `#EFF6F2`, 100 `#DDEEE6`, 200 `#C3E3D4`, 500 `#3C9A7F`, 600 `#1F7A63`, 700 `#17614F`, 800 `#0F4C42`, **900 `#0B3D35` (primary, theme-color)**, 950 `#072A24`.
- **Accents:** mint `#A7D7C2` (highlights, active nav, hover text on dark); ivory `#F6F8F5` (page background); price text = brand-900.
- **Text:** ink `#1F2937`, ink-soft `#4B5563`, ink-muted `#6B7280`. Borders `#E5E7EB`. WhatsApp green `#1FAF38` **only** on WhatsApp actions.
- **Status chips** (soft gradients, rounded-full): emerald = available, won; amber = hold, follow-up due; orange = hot; rose = lost, overdue; sky = new; violet = site visit. Use the `StatusChip` component.
- **Shape:** cards 22px radius, inner media 16px, inputs and buttons `rounded-xl` (12px), chips and pills `rounded-full`.
- **Surfaces:** `glass-shine` for cards and panels (white 58–74% gradient, 1px white/70 border, `backdrop-blur(22px) saturate(190%)`, soft mint inner glow, shadow `0 18px 44px -24px rgba(4,28,24,.32)`); `glass-inset` for inputs and sub-panels; `glass-green` / `glass-dark` (brand-800 → brand-950) for sidebar, top bar and hero areas. **No blur on tables with many rows.**
- **Motion:** cards lift on hover (`-translate-y-1.5`), images scale to 1.04, buttons press to `scale-[0.98]`, 200–300 ms; everything respects `prefers-reduced-motion`.
- **Accessibility:** `focus-visible:ring-2 ring-brand-600`, min 40px tap targets on mobile, WCAG AA contrast, every icon has a label (`aria-label` or visible text).
- **Type scale:** 11–13px meta, 15px body, 22px prices and KPIs, `text-xl` section titles.
- **Layout:** glass-dark sidebar with lucide icons and mint active state; ivory content; top bar with Ctrl+K search (leads, units, projects); tables on desktop and cards on mobile; lead detail with sticky header (name, stage, owner, call, WhatsApp), tabs (Details, Activity, Matches, Documents) and a right rail for the next task; mobile bottom nav (Today, Leads, Inventory, Visits, More).
- **Copy:** short, plain, friendly ("Find It, Make It Yours").
- New components get an entry on the `/design` page.

## Git

- Commit at the end of each milestone (smaller commits within are fine). Never commit `.env` or real customer data. Seed data is fictional.
