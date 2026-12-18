# ADR 0004: Consent and data-request tables arrive with contacts in M2

**Status:** accepted (M1)

DPDP consent records belong to a contact, and access, correction and erasure requests act on contact
data. M1 has no contacts table, so `consents` and `data_requests` are created in M2 in the same migration
as `contacts`, with RLS, isolation fixtures and retention coverage. M1 ships what they depend on: the
versioned privacy notice (`privacy_notices`, Settings → Privacy), per-tenant retention settings, the
retention job and the breach-response runbook.
