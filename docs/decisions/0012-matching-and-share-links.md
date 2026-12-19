# 0012: Matching on demand with reasons, and expiring share pages without buyer details

Status: accepted (M6)

## Context

Agents need to answer "what can I show this buyer?" and "who should I call about this flat?" in
seconds, and send a few options on WhatsApp. Buyers' requirements change often, and inventory moves
every day (holds, bookings, new price sheets).

## Decision

- **No stored match table.** Matches are computed when a lead or unit page opens: a SQL prefilter
  keeps the candidate set small, and one shared TypeScript scorer ranks it. Nothing goes stale when a
  price, a hold or a requirement changes.
- **Scores come with reasons.** Each criterion the buyer gave earns weight; empty criteria are
  ignored rather than counted as misses. The UI shows the reasons (in budget, one BHK off, outside
  their localities), so an agent can trust or override the ranking.
- **Share links are public pages with an expiry.** The token carries the tenant id and a random
  secret; only its blind index is stored. Pages show homes, prices and possession, and never the
  buyer's name or number. Links can be stopped at once and are deleted 90 days after they end.
- **WhatsApp without exposing numbers.** Agents who see masked phones use either a `wa.me` link with
  only the text (they pick the chat on their phone) or a firm template sent by the server, which
  checks WhatsApp consent first.

## Consequences

- Very large firms (tens of thousands of units) may need a materialised candidate view later; the
  scorer stays the same.
- Rental matching waits for Phase 2 rental listings.
