# Put the demo online (Vercel + Supabase), no terminal needed

This puts HomedizaCRM online with the **fictional sample firm only** (`APP_ENV=demo`). Everything is
done by clicking in three websites: **Supabase** (the database), **GitHub** (one button sets the
database up) and **Vercel** (the website).

- **Never put real customer data in the demo.** Sign-in codes are written to the Vercel logs, not
  emailed, so only people with access to your Vercel project can sign in.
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
3. **Project Settings → Database → SSL Configuration**:
   - Click **Download certificate**. A file named like `prod-ca-2021.crt` lands in your Downloads.
   - Turn on **Enforce SSL on incoming connections**.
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
3. Secret 2:
   - Name: `SUPABASE_CA_CERT`
   - Secret: open the downloaded `.crt` file with Notepad (Windows) or TextEdit (Mac), select all,
     copy and paste it here. Include the `-----BEGIN CERTIFICATE-----` and `-----END CERTIFICATE-----`
     lines.
   - Click **Add secret**.
4. Click the **Actions** tab at the top of the repository → **Set up demo database** on the left →
   **Run workflow** → choose the branch with this guide → leave **Add the fictional sample firm**
   ticked → **Run workflow**.
5. Wait for a green tick (2–4 minutes). Click the run to see `Roles ready`, `Migrations applied`
   and `Seeded Sabarmati Realty`. A red cross means something is wrong; open the run, and share the
   red error lines (they never show passwords).

It is safe to press the button again; it skips what already exists.

## Step 3: Vercel (the website)

1. Go to **vercel.com** → **Add New… → Project** → **Import** the `homedizaCRM` repository. Leave
   the framework (Next.js) and build settings as they are.
2. Open **Environment Variables**. Click inside the **Key** box and paste the whole of **block B**;
   Vercel splits it into rows by itself.
3. Add one more row by hand:
   - Key: `DATABASE_CA_CERT`
   - Value: the same certificate text you pasted into GitHub.
4. Click **Deploy** and wait for the confetti (3–5 minutes).

Do **not** add the Supabase password, `DATABASE_ADMIN_URL`, `MIGRATION_DATABASE_URL` or the
`DB_*_PASSWORD` values to Vercel. The website never needs owner access to the database.

## Step 4: Sign in

1. Open the address Vercel shows (like `https://homediza-crm.vercel.app`). You see an amber "Demo
   with sample data" banner.
2. Type `owner@sabarmati.example.com` and press **Send code**.
3. In Vercel: your project → **Logs**. Search for `sign-in code`. Type the 6-digit code into the app.
4. The owner account needs 2FA. In Google Authenticator or Microsoft Authenticator, add an account
   by **entering a setup key**: `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` (demo seed key only). Type the
   6-digit code it shows.

Other sample users (`agent@sabarmati.example.com` and the rest in the README) need no 2FA.

## For developers

- **What the button runs:** `.github/workflows/setup-demo-db.yml` writes `DEMO_SETUP_ENV` to a
  temporary `.env.deploy` and runs `pnpm deploy:db --seed` with `SUPABASE_CA_CERT` as
  `DATABASE_CA_CERT`. With `SUPABASE_PROJECT_REF`, `SUPABASE_POOLER_HOST` and `SUPABASE_DB_PASSWORD`
  set, `scripts/deploy-db.ts` builds the four session-pooler URLs (port 5432, user `role.<ref>`).
  You can run the same command from a clone with your own `.env.deploy`.
- **Block A** holds: `APP_ENV=demo`, `KEY_PROVIDER=local`, `EMAIL_PROVIDER=console`,
  `SMS_PROVIDER=console`, `BETTER_AUTH_SECRET`, `LOCAL_MASTER_KEY`, `BLIND_INDEX_SECRET`,
  `DB_OWNER_PASSWORD`, `DB_APP_PASSWORD`, `DB_AUTH_PASSWORD`, `SUPABASE_PROJECT_REF`,
  `SUPABASE_POOLER_HOST`, `SUPABASE_DB_PASSWORD`. Use `openssl rand -base64 32` for secrets and
  `openssl rand -hex 24` for role passwords.
- **Block B** holds: `APP_ENV`, `KEY_PROVIDER`, `EMAIL_PROVIDER`, `SMS_PROVIDER`, the same three app
  secrets, `CRON_SECRET`, `DB_POOL_MAX=3`, and
  `DATABASE_URL=postgresql://homediza_app.<ref>:<DB_APP_PASSWORD>@<host>:6543/postgres` plus
  `AUTH_DATABASE_URL` for `homediza_auth` (**transaction pooler, port 6543**).
- **APP_URL** is optional on Vercel: it falls back to `https://$VERCEL_PROJECT_PRODUCTION_URL`. Set
  it if you add a custom domain. Sign-in works on the production URL only, not on preview URLs.
- **Certificates** can be pasted in any layout (line breaks, `\n` or one line); `normalizePem()`
  rebuilds them, and connections verify the server with `rejectUnauthorized: true`.
- **Nightly jobs:** Vercel Cron calls `/api/cron/nightly` at 02:15 IST with `CRON_SECRET`. See
  **Settings → Cron Jobs**.
- **Sign-in codes in logs** include the email address. That is acceptable for fictional demo users
  only, which is one reason `APP_ENV=demo` must never hold real data.
- Tested against a local Postgres 16 set up like Supabase (TLS with a private CA, non-superuser admin,
  `anon` default privileges). Not yet tested against a real Supabase project or its pooler.
