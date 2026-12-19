# DPDP Act 2023: how HomedizaCRM supports it

Each tenant firm is the **Data Fiduciary** for its buyers' and contacts' data; HomedizaCRM is its
**Data Processor**. The platform is the fiduciary for login identity data of its users.

| Duty                                                            | Where in the product                                                                          | Milestone                         |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------- |
| Notice in clear language, versioned                             | Settings → Privacy (`privacy_notices`, published versions are immutable)                      | M1                                |
| Consent per contact: source, purpose, timestamp, notice version | `consents` table, recorded by every inbound and import flow                                   | M2 (ADR 0004)                     |
| Access, correction, erasure requests                            | Settings → Privacy → Data requests; data report download; erasure anonymises and is audited   | M9 (ADR 0016)                     |
| Retention per tenant                                            | Settings → Privacy (`tenant_settings.retention`), nightly `retention.sweep` job               | M1 (job), extended each milestone |
| Security safeguards                                             | RLS tenant isolation, AES-256-GCM field encryption with KMS envelope keys, masking, audit log | M1                                |
| Breach response                                                 | [breach-response-runbook.md](./breach-response-runbook.md)                                    | M1                                |
| No full Aadhaar                                                 | Only `aadhaar_last4`; 12-digit Aadhaar-like values are rejected in free text and imports      | M1 (validators), M2 (contacts)    |

Rule for developers: a new table with personal data must be added to the retention job, the isolation
test fixtures and (if it holds identifiers) encrypted via `src/server/crypto`.
