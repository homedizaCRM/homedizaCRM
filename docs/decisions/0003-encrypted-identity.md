# ADR 0003: Encrypted identity data inside Better Auth

**Status:** accepted (M1)

Better Auth stores `users.email`, `users.phone_number` and `auth_verifications.identifier` in plaintext.
`src/server/auth/pii-adapter.ts` wraps the Drizzle adapter:

- `email` and `phone_number` columns hold a platform blind index (HMAC), so lookups and the unique
  constraints still work; `email_enc` and `phone_number_enc` hold AES-256-GCM ciphertext under the
  platform key.
- Verification identifiers (which contain the email or phone) are stored as HMACs.
- Results are decrypted on the way out, so Better Auth and our code see normal values.

`test/db/auth.test.ts` checks that no plaintext email reaches the database.
