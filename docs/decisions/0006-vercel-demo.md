# ADR 0006: Demo deployment on Vercel + Supabase

**Status:** accepted

- New `APP_ENV=demo`: https and verified database TLS are required; local keys and console OTPs are
  allowed so a demo needs no AWS or MSG91. A banner says it holds sample data only. Seeding is
  allowed; `db:reset` is not.
- Supabase: the app uses the provider's `postgres` database. `ensureRolesAndDatabase` detects this
  ("shared" layout) and only grants our roles what they need, without changing Supabase's database or
  schema settings. Re-runs check SUPERUSER, BYPASSRLS and REPLICATION instead of restating them,
  because hosted admins are not superusers. The Data API is turned off, since we never use it.
- TLS: `DATABASE_CA_CERT` enables `rejectUnauthorized` with the provider CA plus public roots.
- No long-running worker on Vercel: Vercel Cron calls `/api/cron/nightly` with `CRON_SECRET`. Tenant
  ids come from the server-written pg-boss schedules; each tenant runs in its own `withTenant()`.
- Migrations run from a developer machine (`pnpm deploy:db`), so Vercel never holds owner or admin
  credentials.
