# 0015: Park two-step sign-in (TOTP 2FA)

Status: accepted (product owner's decision, December 2026)

## Context

M1 made TOTP 2FA required for Owner and Admin. While the product is being tried and shown to broker
firms, the product owner asked to remove the code step for everyone and keep the work for later.

## Decision

- A single env switch, `MFA_MODE` (`off` | `on`), default **`off`**.
- `off`: no one is asked for a code, earlier enrolments are ignored, `/mfa` sends people to Today,
  the 2FA card in Settings → Security is hidden and new enrolments are refused.
- `on`: the M1 behaviour returns unchanged (Owner and Admin must enrol; enrolled users verify each
  sign-in). The enrolment data in `user_mfa` is kept, so nothing has to be set up again.
- All 2FA code (`src/server/auth/mfa.ts`, the `/mfa` screens, actions and audit events) stays in the
  repository and must keep compiling and passing its tests.

## Consequences

- Owner and Admin accounts are protected by password, rate limits, idle timeout and the device
  list only. That is weaker: switch `MFA_MODE=on` before the first paying firm stores real buyer data.
