# Personal data breach response runbook

Applies to HomedizaCRM (the platform) and helps tenant firms meet their duties as Data Fiduciaries under
the Digital Personal Data Protection Act, 2023 and the DPDP Rules. Keep this short and practical; review it
every six months and after every incident.

## Roles

| Role          | Who                            | Does                                        |
| ------------- | ------------------------------ | ------------------------------------------- |
| Incident lead | On-call engineer, then the CTO | Runs the response, owns the timeline        |
| Security      | Security lead                  | Containment, forensics, key rotation        |
| Privacy       | Grievance / privacy officer    | Board and tenant notices, regulator contact |
| Comms         | Founder or delegate            | Customer and public messages                |

## 0. First hour: detect and contain

1. Open an incident channel and an incident document (time in IST, who, what).
2. Classify: what data (phone, email, PAN, bank, documents, audit), which tenants, how many people, still ongoing?
3. Contain without destroying evidence:
   - Revoke exposed credentials: rotate `BETTER_AUTH_SECRET` (signs everyone out), database passwords,
     AWS access keys, MSG91/SES keys, webhook secrets.
   - If a tenant's data key may be exposed: disable the KMS key grant, rotate the tenant DEK
     (`tenant_keys` new version) and re-encrypt.
   - Block abusive IPs at the edge; raise rate limits' strictness; take affected routes offline if needed.
4. Snapshot evidence: database snapshot, S3 access logs, CloudTrail, app logs, `audit_events` export.

## 1. Within 24 hours: assess

- Use `audit_events` (hash-chained; run the `audit.chain-verify` job for affected tenants) to see who
  read or exported what. Exports are logged with `export.run`.
- Decide if this is a "personal data breach" (unauthorised processing, accidental disclosure, loss of
  access, alteration or destruction). When unsure, treat it as one.

## 2. Notify (DPDP)

- **Data Protection Board of India:** an intimation without delay, and a detailed report within
  **72 hours** of becoming aware (or longer if the Board allows): nature, extent, timing, location,
  likely impact, measures taken, findings on the cause, and who was notified.
- **Tenant firms** (they are the Data Fiduciaries for their contacts): notify each affected tenant owner
  without delay with what we know, so they can meet their own duties.
- **Affected people:** without delay, in plain language: what happened, when, likely consequences, what
  we did, what they can do, and a contact for questions. Tenants send these for their contacts; we help
  with templates and lists (never send full numbers in the notice).
- CERT-In: report qualifying cyber incidents within 6 hours (CERT-In directions, April 2022).

## 3. Recover and learn

- Fix the cause, add a regression test (isolation suite if it was cross-tenant), redeploy.
- Write a blameless post-incident review within 10 working days. Update this runbook.
- Keep the incident record for at least 1 year.

## Contacts (fill in per environment, never commit secrets)

- Data Protection Board portal: _link_
- CERT-In: incident@cert-in.org.in
- AWS support plan / KMS key admins: _names_
