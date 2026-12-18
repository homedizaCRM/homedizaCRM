# ADR 0001: Our own TOTP instead of Better Auth's two-factor plugin

**Status:** accepted (M1)

## Context

Owners and admins must pass TOTP before reaching the app. Better Auth's `twoFactor` plugin only intercepts
the sign-in paths for email+password, username and phone. Our users sign in with an email OTP, which
that hook does not cover, so the plugin would issue a full session with no second step.

## Decision

- `user_mfa` holds the TOTP secret (encrypted with the platform key), enrolment time, the last used time
  step and hashed single-use backup codes.
- Sessions carry `mfaVerifiedAt`. `getTenantContext()` refuses tenant access until it is set for anyone
  enrolled, and forces enrolment for roles in `MFA_REQUIRED_ROLES` (owner, admin).
- `otplib` verifies codes with ±1 step tolerance and rejects reuse of a time step (`afterTimeStep`).
- Verify attempts are rate limited (`LIMITS.mfaVerify`) and audited (`mfa.verify`, `mfa.verify_failed`).

## Consequences

We own about 100 lines of security code, covered by E2E (enrol and verify) tests. If Better Auth adds
OTP-path support we can revisit.
