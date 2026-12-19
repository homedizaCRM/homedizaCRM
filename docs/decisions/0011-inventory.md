# 0011: Inventory as towers and units, with holds, price sheets and all-or-nothing uploads

Status: accepted (M5)

## Context

Brokers sell new projects (many towers, hundreds of flats) and resale flats from owners. Agents need
to see at a glance which flats are free, keep one aside for a buyer for a day, and quote the real
all-in cost, not just the base rate. Developers send unit lists as spreadsheets that change weekly.

## Decision

- **No floors table.** A tower has `total_floors`; each unit has a `floor`. The stacking plan draws
  every floor of a tower, so empty floors are visible.
- **Resale units live in the same `units` table** with `listing_kind = resale` and no project or
  tower required (society and locality instead). One search and one unit card serve both.
- **Holds have an end time.** `hold_until` is set on hold; any read treats an expired hold as
  available and a sweep resets the row. No buyer is held forever by a forgotten click. A hold is
  only possible on an available (or expired) unit, guarded in the `UPDATE` itself so two agents
  cannot hold the same flat.
- **Price sheets are versions.** A project can have many; one is active. Prices are worked out in
  integer paise by one shared function, so the unit card and the stored price always agree.
  Repricing never touches booked or sold units.
- **Bulk upload is all-or-nothing.** The file is checked in full and nothing is saved while any row
  has an error, so a half-applied price list never reaches agents. Upload again to update: rows
  match on tower + unit number.

## Consequences

- Phase 2 shared inventory (`project_shares`) can expose the same towers and units read-only to
  another firm without a new model.
- Odd layouts (podium floors, duplexes) are stored as units on their lowest floor.
