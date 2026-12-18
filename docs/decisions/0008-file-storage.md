# ADR 0008: Uploads pass through the app; reads use 60-second presigned links

**Status:** accepted (Dec 2026).

## Context

M2 adds documents and voice notes on leads. CLAUDE.md requires a private bucket with SSE-KMS, keys
under `tenant/<tenantId>/...`, access only through 60 s presigned URLs issued after a policy check,
and an audit entry. Files are small (brochures, KYC copies, voice notes up to 4 MB).

## Decision

- **Upload:** the browser sends the file to the `attachments.upload` server action. The server checks
  the permission and lead scope, reads the first bytes to confirm the real type (PDF, JPEG, PNG, WebP,
  WebM, Ogg, MP4/M4A, MP3; the declared type is ignored), caps the size at 4 MB, and writes the object
  itself with SSE-KMS. No presigned PUT is issued, so a client can never choose a key or skip the checks.
- **Key:** `tenant/<tenantId>/attachments/<uuid>`. The file name is stored only as `file_name_enc`;
  it never appears in the key, a URL or a log.
- **Read:** `GET /api/files/<id>` (`defineRoute`, `lead.read`) loads the attachment inside
  `withTenant`, checks the lead is in the user's scope, writes `attachment.view` or
  `attachment.download` to the audit log, then redirects to a presigned GET that lives 60 s.
- **Providers:** `STORAGE_PROVIDER=s3` (AWS, or MinIO locally), `disk` (development and tests only;
  env validation refuses it elsewhere) or `none` (the Documents tab says storage isn't set up).
  Staging and production require `S3_SSE=aws:kms` and `S3_KMS_KEY_ID`.
- **CSP:** `media-src` and `img-src` allow the bucket's origin so voice notes and images can play.
- **Retention:** attachments of purged leads, and soft-deleted attachments older than 30 days, are
  removed from storage by the nightly sweep.

## Consequences

- Upload size is bounded by the server action body limit (4.5 MB on Vercel). Larger files (M5 price
  sheets, brochures) will need presigned PUTs with a server-side check after upload.
- The live demo has no bucket, so its Documents tab shows a notice. Supabase Storage (S3-compatible)
  can be connected later by setting the `S3_*` variables.
