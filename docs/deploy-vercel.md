# Deploy the demo on Vercel + Supabase

This puts the app online with the **fictional sample firm only** (`APP_ENV=demo`). Sign-in codes are
printed to the Vercel logs instead of being emailed, so only someone with access to your Vercel
project can sign in. **Never put real customer data in a demo.** A real launch needs AWS KMS, SES,
MSG91 and `APP_ENV=production` (see `src/server/env.ts`).

You need: a Supabase account, a Vercel account linked to GitHub, and on your computer Node 22,
pnpm 10 and a clone of this repository.

## 1. Supabase project

1. Go to supabase.com → **New project**. Region: **South Asia (Mumbai)**. Save the database password
   somewhere safe; you need it in step 2.
2. **Project Settings → Data API**: turn **Enable Data API off**. The app talks to Postgres directly
   and never uses Supabase's public API, so nothing should listen there.
3. **Project Settings → Database → SSL Configuration**: **Download certificate**
   (`prod-ca-2021.crt`). Turn on **Enforce SSL on incoming connections**.
4. Click **Connect** (top of the dashboard). Note two connection strings:
   - **Session pooler** (port `5432`), for setup from your computer
   - **Transaction pooler** (port `6543`), for the app on Vercel

   Both look like `postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:<port>/postgres`.
   Note the `<project-ref>` and the host.

## 2. Create the database roles, tables and sample firm (from your computer)

Generate five random secrets (run this five times, or once per line below):

```bash
openssl rand -base64 32
```

Create a file `.env.deploy` in the repo folder (it is git-ignored; never commit it). Replace every
`<...>`. Use **new, different** passwords for the three `homediza_*` roles; they are not your Supabase
password.

```
APP_ENV=demo
APP_URL=https://<your-project>.vercel.app
KEY_PROVIDER=local
EMAIL_PROVIDER=console
SMS_PROVIDER=console
BETTER_AUTH_SECRET=<secret 1>
LOCAL_MASTER_KEY=<secret 2>
BLIND_INDEX_SECRET=<secret 3>
DB_OWNER_PASSWORD=<new password A>
DB_APP_PASSWORD=<new password B>
DB_AUTH_PASSWORD=<new password C>
DATABASE_ADMIN_URL=postgresql://postgres.<ref>:<supabase password>@<host>:5432/postgres
MIGRATION_DATABASE_URL=postgresql://homediza_owner.<ref>:<password A>@<host>:5432/postgres
DATABASE_URL=postgresql://homediza_app.<ref>:<password B>@<host>:5432/postgres
AUTH_DATABASE_URL=postgresql://homediza_auth.<ref>:<password C>@<host>:5432/postgres
DATABASE_CA_CERT="<paste the whole prod-ca-2021.crt, including BEGIN/END lines>"
```

Then:

```bash
pnpm install
```

```bash
pnpm deploy:db --seed
```

You should see `Roles ready`, `Migrations applied` and `Seeded Sabarmati Realty`. It is safe to run
again; `--seed` skips the firm if it already exists.

## 3. Vercel project

1. vercel.com → **Add New → Project** → import the `homedizaCRM` GitHub repository. Leave the
   framework (Next.js) and build settings as detected; `vercel.json` sets the Mumbai region and the
   nightly cron.
2. Before deploying, open **Environment Variables** and add these (Production):

| Name                                                           | Value                                                                                              |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                                      | `demo`                                                                                             |
| `APP_URL`                                                      | `https://<your-project>.vercel.app` (exactly your production URL)                                  |
| `BETTER_AUTH_SECRET`, `LOCAL_MASTER_KEY`, `BLIND_INDEX_SECRET` | same values as `.env.deploy`                                                                       |
| `KEY_PROVIDER`                                                 | `local`                                                                                            |
| `EMAIL_PROVIDER`, `SMS_PROVIDER`                               | `console`                                                                                          |
| `DATABASE_URL`                                                 | `postgresql://homediza_app.<ref>:<password B>@<host>:6543/postgres` (**transaction pooler, 6543**) |
| `AUTH_DATABASE_URL`                                            | `postgresql://homediza_auth.<ref>:<password C>@<host>:6543/postgres`                               |
| `DATABASE_CA_CERT`                                             | the whole certificate text                                                                         |
| `DB_POOL_MAX`                                                  | `3`                                                                                                |
| `CRON_SECRET`                                                  | `<secret 4>`                                                                                       |

Do **not** add `DATABASE_ADMIN_URL`, `MIGRATION_DATABASE_URL` or the `DB_*_PASSWORD` values to
Vercel. The website never needs owner or admin access. 3. **Deploy**. If the URL Vercel gives you differs from `APP_URL`, update `APP_URL` and redeploy.

## 4. Sign in

1. Open your URL. You should see the amber "Demo with sample data" banner.
2. Enter `owner@sabarmati.example.com` and press **Send code**.
3. In Vercel: **your project → Logs**, search `sign-in code`. Enter the 6-digit code.
4. For 2FA, add `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` to an authenticator app (seed key, demo only).

Agents (`agent@sabarmati.example.com` and others in the README) need no 2FA.

## Notes

- **Preview deployments** have their own URLs, which don't match `APP_URL`, so sign-in only works
  on the production URL.
- **Nightly jobs:** Vercel Cron calls `/api/cron/nightly` at 02:15 IST with `CRON_SECRET`. Check it under
  **Settings → Cron Jobs**; a manual run returns counts like `{"tenants":1,...}`.
- **Sign-in codes in logs** include the email address. That is acceptable for fictional demo users
  only; this is one reason `APP_ENV=demo` must never hold real data.
- Tested against a local Postgres 16 set up like Supabase (TLS with a private CA, non-superuser admin,
  `anon` default privileges). Not yet tested against a real Supabase project or its pooler.
