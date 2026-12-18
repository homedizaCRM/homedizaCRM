# ADR 0007: Email and password sign-in instead of one-time codes

**Status:** accepted (Dec 2026). Supersedes the sign-in part of ADR 0005.

## Context

Email and SMS one-time codes cost money on every sign-in (SMS especially, with DLT templates). The
firm asked for plain email and password to keep running costs down.

## Decision

- Better Auth `emailAndPassword`: scrypt-hashed passwords in `auth_accounts.password`, 10–128
  characters, no composition rules (NIST SP 800-63B). The email OTP and phone OTP plugins are removed.
- Sign-up (`/sign-up`) creates a login; firm creation and invite acceptance work as before.
- Forgotten password: a single-use reset link by email (`/forgot-password` → `/reset-password`),
  valid 30 minutes. A reset signs the user out everywhere and is audited (`auth.password_reset`).
  Unknown emails get the same answer and no email.
- Limits: per email (blind-indexed) 10 sign-in attempts per 15 minutes (`LIMITS.passwordSignIn`),
  even with the right password, and 3 reset emails per hour (`LIMITS.passwordReset`). Looser per-IP
  limits in Better Auth cover sign-up, sign-in and reset.
- Owner and Admin still need TOTP 2FA (free; authenticator app).
- Sample users get `SEED_DEV_PASSWORD` locally. A deployed demo must set `SEED_PASSWORD`, so the
  public demo's password is never in the repository.

## Consequences

- Email is still used for invites and password resets (cheap). SMS is no longer needed for sign-in.
- Emails are not verified at sign-up. Someone could register another person's address; that person
  can take the account back with a password reset. Invites still bind to the invited email.
