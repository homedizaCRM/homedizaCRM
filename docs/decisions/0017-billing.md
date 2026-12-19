# 0017: Billing (plans, invoices, read-only, platform view)

Status: accepted (M10, December 2026)

## Context

HomedizaCRM is sold to broker firms. The product owner chose: ₹499 per user per month plus 18% GST,
a 14-day free trial, then 7 days' grace, then **read-only** (the firm can still see and export its
data, nothing is deleted). Payments will use Razorpay, but the keys are not ready yet, so the app
must work end to end with a stand-in ("stub") provider.

Homediza also needs a platform view of all firms (who is in trial, who has paid). That reads across
firms, which the tenant-isolation rules (CLAUDE.md rule 1) do not allow on any shortcut path: no
`BYPASSRLS`, no `SECURITY DEFINER`, no policy using `true`. A first draft kept billing in global
"platform" tables read by the identity role; the isolation catalogue test failed it, rightly, so the
design below keeps every firm's billing inside that firm's own locked rows.

## Decision

- **Tenant tables.** `subscriptions` (one row per firm: status, trial end, paid-through, price per
  seat, seats, provider, provider subscription id) and `billing_invoices` (Homediza's GST invoice to
  the firm) have `tenant_id`, ENABLE + FORCE RLS, the `tenant_isolation` policy, a tenant FK, and are
  reached only through `withTenant()`. The app role may insert and update a plan but never delete
  it, and may insert invoices but never edit or delete them (GST: kept for 8 years; the tenant FK is
  `ON DELETE RESTRICT`).
- **Three global tables with no firm data**, on the catalogue allow-list:
  `billing_invoice_counters` (Homediza's invoice number per financial year, `HDZ/2026-27/0001`,
  bumped inside the firm's transaction like `rate_limits`), `billing_webhook_events` (provider event
  ids already handled) and `platform_admins` (user ids; only the identity role can read it).
- **Trial.** A firm's plan row is created on first use (the context loader, in the same transaction
  that loads the membership) or by the nightly sweep. The plan is read in the **same single query**
  as the membership, so billing adds no round trip to a page.
- **Phases** (`src/lib/billing.ts`, pure): trial → active → grace (7 days after the paid-through
  date) → read-only. `comped` firms (free plans) are never restricted.
- **Read-only.** `ctx.billing.readOnly` makes every tenant action and every non-GET tenant route
  fail with `read_only` (HTTP 402), in the wrappers, so no feature can forget it. Queries, exports
  and GET downloads keep working. Exempt, by an explicit `allowWhenReadOnly` on the action: paying
  and cancelling, DPDP data requests (the firm must still honour buyers' rights), marking
  notifications read and deactivating members (to reduce seats).
- **Seats** = active members except channel partners (`FREE_SEAT_ROLES` in policy). Permission
  `billing.manage` (owner, admin, accounts). Billing notices go to owner and accounts.
- **Provider.** `BILLING_PROVIDER=stub` (default; local, demo) charges at once and renews nightly.
  `razorpay` creates a Razorpay subscription whose `notes.tenant_id` our server writes, and returns
  the hosted payment page. Staging and production must use `razorpay` (env check).
- **Webhook.** `/api/billing/razorpay` verifies the HMAC over the raw body. The firm is the
  server-written `notes.tenant_id` inside the signed body; inside that firm's transaction the
  provider subscription id must match the one stored on its plan, or nothing happens. Event ids are
  recorded so a retried delivery does nothing twice.
- **GST invoice.** Same PDF layout as brokerage invoices; SAC 997331; CGST + SGST when the firm's
  state matches Homediza's (`PLATFORM_STATE_CODE`), IGST otherwise. Supplier details come from env
  (`PLATFORM_*`), buyer details from the firm's Settings → Firm at the time of issue.
- **Audit.** `billing.pay`, `billing.checkout`, `billing.cancel`, `billing.renew`,
  `billing.payment`, `billing.status`, `billing.invoice_pdf`, and platform actions, all in the
  firm's own `audit_events`.
- **Platform view (M10c).** Platform admins are listed in `platform_admins` (added only with
  `pnpm platform:admin <email>`, run as the owner role). The firm list comes from the server's own
  nightly job schedule (one per firm, written at firm creation), and each firm is read through
  `withTenant()` with that id. Actions on a firm (extend trial, make free) carry a server-signed
  firm token, never a raw id from the browser, and are audited in that firm's log with the admin's
  user id. The platform view shows plan facts only (name, seats, dates, amounts), never leads or
  contacts.

## Consequences

- Isolation tests cover both billing tables like any other; no new bypass exists.
- The platform list does one short transaction per firm. That is fine for hundreds of firms; past
  that it can move to a nightly summary written by each firm's own sweep.
- Adding Razorpay later is configuration only: four env vars on Vercel, then `BILLING_PROVIDER=razorpay`.
