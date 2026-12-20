# Put the demo online (Vercel + Supabase), no terminal needed

This puts HomedizaCRM online with the **fictional sample firm only** (`APP_ENV=demo`). Everything is
done by clicking in three websites: **Supabase** (the database), **GitHub** (one button sets the
database up) and **Vercel** (the website).

- **Never put real customer data in the demo.** Emails (password resets, invites) are written to the
  Vercel logs, not sent.
- A real launch later needs AWS KMS, SES, MSG91 and `APP_ENV=production`.
- Treat every password and secret below like a bank PIN. Keep them in a password manager. Never
  post them in chat, email or GitHub issues.

## Step 1: Supabase (the database)

1. Go to **supabase.com** and sign in. Click **New project**.
   - Name: `homediza-demo`
   - Database password: click **Generate a password**, then **copy it into your password
     manager**. You need it in step 2.
   - Region: **South Asia (Mumbai)**
   - Click **Create new project** and wait about 2 minutes.
2. Left menu → **Project Settings** (gear) → **Data API**. Turn **Enable Data API** off and save.
   The app talks to the database directly, so this public door should stay closed.
3. **Project Settings → Database → SSL Configuration**: turn on **Enforce SSL on incoming
   connections**. (No need to download the certificate: Supabase's public certificate is built
   into the app.)
4. Click **Connect** at the top of the page. Under **Session pooler** you see a line like
   `postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`.
   Write down two parts of it:
   - the **project ref**: the letters after `postgres.` (here `abcdefghijklmnop`)
   - the **pooler host**: the part after `@` and before `:5432` (here
     `aws-0-ap-south-1.pooler.supabase.com`)

These two are not secret. With them, two text blocks are prepared for you: block **A** (for GitHub)
and block **B** (for Vercel). Block A has one gap, `SUPABASE_DB_PASSWORD=`, where you paste your
Supabase password yourself.

## Step 2: GitHub (one button sets up the database)

1. Open the repository on github.com → **Settings** → **Secrets and variables** → **Actions** →
   **New repository secret**.
2. Secret 1:
   - Name: `DEMO_SETUP_ENV`
   - Secret: paste **block A**, with your Supabase password filled in after
     `SUPABASE_DB_PASSWORD=`.
   - Click **Add secret**.
3. Click the **Actions** tab at the top of the repository → **Set up demo database** on the left →
   **Run workflow** → choose the branch with this guide → leave **Add the fictional sample firm**
   ticked → **Run workflow**.
4. Wait for a green tick (2–4 minutes). Click the run to see `Roles ready`, `Migrations applied`
   and `Seeded Sabarmati Realty`. A red cross means something is wrong; open the run, and share the
   red error lines (they never show passwords).

It is safe to press the button again; it skips what already exists.

**Make yourself Homediza staff** (to open `/platform`, the list of all firms and their plans): first
sign up on the website with your own email. Then run the same workflow again and type that email in
**Optional: email of an account already signed up on the site**. When the run is green, sign in and
open `/platform`. The email shows in the run's details, which only people with access to this
repository can see.

## Step 3: Vercel (the website)

1. Go to **vercel.com** → **Add New… → Project** → **Import** the `homedizaCRM` repository. Leave
   the framework (Next.js) and build settings as they are.
2. Open **Environment Variables**. Click inside the **Key** box and paste the whole of **block B**;
   Vercel splits it into rows by itself.
3. Click **Deploy** and wait for the confetti (3–5 minutes).

Do **not** add the Supabase password, `DATABASE_ADMIN_URL`, `MIGRATION_DATABASE_URL` or the
`DB_*_PASSWORD` values to Vercel. The website never needs owner access to the database.

## Step 4: Sign in

1. Open the address Vercel shows (like `https://homediza-crm.vercel.app`). You see an amber "Demo
   with sample data" banner.
2. Type `owner@sabarmati.example.com` and the demo password (the `SEED_PASSWORD` in block A; it is
   never in the code). Press **Sign in**.
3. You land on **Today**. No authenticator code is asked: two-step sign-in is parked for now
   (ADR 0015). The other sample users (`agent@sabarmati.example.com` and the rest in the README)
   sign in the same way.

## For developers

- **What the button runs:** `.github/workflows/setup-demo-db.yml` writes `DEMO_SETUP_ENV` to a
  temporary `.env.deploy` and runs `pnpm deploy:db --seed` with `DATABASE_CA_CERT=supabase`. With `SUPABASE_PROJECT_REF`, `SUPABASE_POOLER_HOST` and `SUPABASE_DB_PASSWORD`
  set, `scripts/deploy-db.ts` builds the four session-pooler URLs (port 5432, user `role.<ref>`).
  You can run the same command from a clone with your own `.env.deploy`.
- **Block A** holds: `APP_ENV=demo`, `KEY_PROVIDER=local`, `EMAIL_PROVIDER=console`,
  `SMS_PROVIDER=console`, `BETTER_AUTH_SECRET`, `LOCAL_MASTER_KEY`, `BLIND_INDEX_SECRET`,
  `DB_OWNER_PASSWORD`, `DB_APP_PASSWORD`, `DB_AUTH_PASSWORD`, `SUPABASE_PROJECT_REF`,
  `SUPABASE_POOLER_HOST`, `SUPABASE_DB_PASSWORD`, `SEED_PASSWORD`. Use `openssl rand -base64 32` for secrets and
  `openssl rand -hex 24` for role passwords.
- **Block B** holds: `APP_ENV`, `KEY_PROVIDER`, `EMAIL_PROVIDER`, `SMS_PROVIDER`, the same three app
  secrets, `CRON_SECRET`, `DB_POOL_MAX=3`, and
  `DATABASE_URL=postgresql://homediza_app.<ref>:<DB_APP_PASSWORD>@<host>:6543/postgres` plus
  `AUTH_DATABASE_URL` for `homediza_auth` (**transaction pooler, port 6543**), and
  `DATABASE_CA_CERT=supabase`.
- **APP_URL** is optional on Vercel: it falls back to `https://$VERCEL_PROJECT_PRODUCTION_URL`. Set
  it if you add a custom domain. Sign-in works on that address only: the sign-in pages on any other
  address (the `*.vercel.app` alias, previews) send you there.
- **`DATABASE_CA_CERT=supabase`** uses Supabase's public Root 2021 CA from `src/lib/known-cas.ts`
  (valid until 26 Apr 2031). A pasted PEM still works, in any layout (line breaks, `\n` or one line); `normalizePem()`
  rebuilds them, and connections verify the server with `rejectUnauthorized: true`.
- **Nightly jobs:** Vercel Cron calls `/api/cron/nightly` at 02:15 IST with `CRON_SECRET`. See
  **Settings → Cron Jobs**.
- **Emails in logs** (password-reset links, invites) include the address. That is acceptable for
  fictional demo users only, which is one reason `APP_ENV=demo` must never hold real data.
- **Sample user passwords** come from `SEED_PASSWORD` in block A, or from a separate repository
  secret `SEED_PASSWORD` (it wins when both are set). Re-running the button sets them again on an
  already seeded demo. At least 10 characters, no quotes.
- Tested against a local Postgres 16 set up like Supabase (TLS with a private CA, non-superuser admin,
  `anon` default privileges). Not yet tested against a real Supabase project or its pooler.

## How Claude runs this for you (automation)

Claude Code works from a cloud session, not your browser. It reaches each service through its
official API with a key you entered once in a secure form (Claude never sees the key's value):

| Service  | How Claude reaches it                     | What it does                                                   |
| -------- | ----------------------------------------- | -------------------------------------------------------------- |
| GitHub   | Built-in GitHub access to this repository | Commits, pushes, runs **Set up demo database**, reads its logs |
| Supabase | Management API with your access token     | Checks health, restarts, runs read-only checks on the database |
| Vercel   | Vercel API with your access token         | Sets environment variables, deploys, reads logs (reset emails) |

- Keys live on the cloud environment **homedizaCRM** (Claude → Settings → environments). Create
  them with an expiry (30 days) and replace them there when they expire.
- Every push to the branch deploys automatically on Vercel. After a deploy, Claude signs in to the
  live demo with the sample users to check it.
- The live demo is at `https://homediza-crm.vercel.app` (and `crm.homediza.com`, which redirects
  there).
