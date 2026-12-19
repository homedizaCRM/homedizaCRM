# 0016: Data requests and erasure

Status: accepted (M9, December 2026)

## Context

The DPDP Act 2023 lets a buyer ask a firm to see, correct or delete their personal data. The firm
(the Data Fiduciary) must answer in a reasonable time and keep proof that it did. HomedizaCRM is the
firm's processor, so it must give the firm a place to record each request and a safe way to act on
it. GST law also requires the firm to keep invoices and the bookings behind them.

## Decision

- **One table, `data_requests`** (tenant-scoped, FORCE RLS): kind `access | correction | erasure`,
  channel, status `open | done | rejected`, `received_on`, `due_on` (received + 30 days), the
  matched `contact_id` (composite tenant FK, `ON DELETE SET NULL`), short details and outcome
  (≤ 1000 characters; Aadhaar-shaped numbers are refused and the form asks staff not to type phones or emails),
  who recorded and who closed it.
- **Finding the person**: by the lead the request was opened from, or by mobile number / email via the
  blind-index hashes. The typed phone or email is never stored. If two contacts match, the request is
  refused so staff can open it from the right lead.
- **Access**: owners and admins (`privacy.manage`) download a JSON report of what the firm holds
  (person, enquiries, consents, visits, message metadata, count of staff notes). The download is
  rate-limited and audited with counts only.
- **Correction**: done on the lead as usual; the request records what was changed.
- **Erasure** (type `ERASE` to confirm, rate-limited, audited with counts):
  - The contact row stays (so consents and bookings still point at something) but is anonymised:
    name becomes "Erased contact"; phones, email, PAN, Aadhaar last 4, language, city and custom
    values are cleared; hashes are cleared so the person can never be found again.
  - Consents lose their evidence and are marked withdrawn.
  - Notes, activities, tasks, notifications, share links, inbound payloads, import rows and files of
    the person's leads are deleted; message text, call notes, recordings and visit pickup addresses
    and feedback are cleared; stored files are deleted from S3.
  - Leads without a booking are removed; leads with a booking stay (anonymised, no custom values,
    tags or notes) so invoices and receipts remain valid.
  - An erasure request cannot be closed as "done" without running the erase step.
- **Retention**: closed requests are deleted 36 months after they were closed. The audit log keeps
  its own trail.

## Consequences

- Erasure cannot be undone. The audit log shows that it happened and how many records were touched,
  never what they held.
- Request intake by the buyer themselves (a public form) is not built yet; staff record requests that
  arrive by email, phone, letter or in person.
