# ADR 0002: `__Secure-` session cookie instead of `__Host-`

**Status:** accepted (M1)

Better Auth names cookies `__Secure-<prefix>.session_token` when `useSecureCookies` is on and offers no
`__Host-` option without patching. `__Secure-` still requires HTTPS. We get the `__Host-` guarantees
another way: no `Domain` attribute (host-only cookie) and `Path=/`. Cookies stay `HttpOnly` and
`SameSite=Lax`, and mutating routes check `Origin`. On http://localhost the cookie is `hdz.session_token`
without the prefix, because browsers reject prefixed cookies on insecure origins. Staging and production
refuse to start without https (`src/server/env.ts`).
