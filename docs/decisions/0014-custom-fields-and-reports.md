# 0014: Custom fields, reports and exports

Status: accepted (M8)

## Context

Firms track things the core model doesn't have (home loan needed, preferred floor, loan bank) and
want to see their numbers by those things. Exports are the riskiest feature in a CRM: a list of
buyers with phone numbers is exactly what leaves a firm with a departing agent.

## Decision

- **Custom values live in a `custom jsonb` column** on leads, contacts, projects, units and
  bookings, keyed by a field key. Definitions are in `custom_field_defs`. We chose this over an
  entity-attribute-value table so a record and its fields load, merge, purge and stay under RLS
  together, with no extra table to secure. A CHECK keeps the column an object under 16 KB.
- **Keys are never reused** and **types never change**, so stored values never change meaning.
  Archiving hides a field but keeps its values.
- **No personal identifiers in custom fields.** Text values refuse Aadhaar, phone, email and PAN
  shapes, because custom values are not encrypted. Audit entries list changed field keys, not values.
- **Reports run on the same scope helpers as the screens** (`leadVisible`, `visibleBooking`). Only
  pick-list and yes/no fields can be grouped by; the key is validated against a strict pattern
  before it is used in SQL.
- **Saved reports** are personal by default. Sharing with the firm, or deleting a shared report,
  needs `settings.manage`.
- **Exports** are CSV route handlers (not actions) so the browser downloads a file. They need
  `export.run` plus `lead.export` (leads) or `report.read` (reports), are capped at 5,000 rows, are
  rate-limited per user, and are audited as `export.run` with filters and row counts only. Each file
  starts and ends with a watermark: firm, user name and email, time in IST. Phones go through the same
  masking serialiser as the screens; emails, PAN and Aadhaar are never exported. Cells starting with
  `= + - @` are prefixed with `'` so spreadsheets don't run them.

## Consequences

- Filtering lists by custom fields needs JSON path queries; we will add GIN indexes if firms ask.
- The data-request erasure step (when built) must reset `custom` on the contact and its leads.
