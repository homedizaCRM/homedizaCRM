import "server-only";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { decryptField, encryptField } from "@/server/crypto";
import { attachments } from "@/server/db/schema";
import { ValidationError } from "@/server/ops/errors";
import { deleteObject, objectKey, putObject, storageEnabled } from "@/server/storage";
import { baseType, sniffType } from "@/lib/file-sniff";
import { DOCUMENT_TYPES, MAX_ATTACHMENT_BYTES, VOICE_TYPES } from "@/lib/lead-options";
import { uuidv7 } from "@/lib/uuid";
import { F } from "./leads";

const ALLOWED: Record<"document" | "voice_note", readonly string[]> = {
  document: DOCUMENT_TYPES,
  voice_note: VOICE_TYPES,
};

/**
 * Check an uploaded file (size, sniffed type), put it in the tenant's private bucket and record
 * it as an attachment of `entityType`/`entityId`. The file name is encrypted. Callers check scope
 * and permission first and audit the upload in the same transaction.
 */
export async function storeAttachment(
  tx: Tx,
  ctx: { tenantId: string; userId: string },
  opts: {
    file: File;
    kind: "document" | "voice_note";
    entityType: string;
    entityId: string;
    fieldKey?: string | null;
    durationSec?: number | null;
  },
) {
  if (!storageEnabled()) throw new ValidationError("File storage is not set up yet.");
  const f = opts.file;
  if (f.size === 0 || f.size > MAX_ATTACHMENT_BYTES)
    throw new ValidationError("Files can be up to 4 MB.", { file: ["Files can be up to 4 MB."] });
  const bytes = new Uint8Array(await f.arrayBuffer());
  const sniffed = sniffType(bytes);
  const declared = baseType(f.type || "");
  const allowed = ALLOWED[opts.kind];
  const type =
    sniffed && allowed.includes(sniffed) && (declared === sniffed || !declared) ? sniffed : null;
  // MediaRecorder on some browsers labels mp4 audio as video/mp4 or webm audio as video/webm.
  const lenient =
    opts.kind === "voice_note" &&
    sniffed &&
    allowed.includes(sniffed) &&
    declared.replace(/^video\//, "audio/") === sniffed;
  const contentType = type ?? (lenient ? sniffed : null);
  if (!contentType)
    throw new ValidationError("This file type isn't allowed.", {
      file: [
        opts.kind === "document" ? "Use PDF, JPG, PNG or WEBP." : "Use a recorded voice note.",
      ],
    });
  const fileName = (f.name || "file").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 160);
  const key = objectKey(ctx.tenantId, opts.kind === "voice_note" ? "voice" : "docs");
  await putObject(ctx.tenantId, key, bytes, contentType);
  const id = uuidv7();
  await tx.insert(attachments).values({
    id,
    tenantId: ctx.tenantId,
    entityType: opts.entityType,
    entityId: opts.entityId,
    kind: opts.kind,
    fieldKey: opts.fieldKey ?? null,
    fileNameEnc: await encryptField(tx, ctx.tenantId, F.attachmentName, fileName),
    contentType,
    sizeBytes: f.size,
    durationSec: opts.durationSec ?? null,
    storageKey: key,
    uploadedBy: ctx.userId,
  });
  return { id, contentType, sizeBytes: f.size };
}

/** Soft-delete an attachment row and remove its bytes; the row stays for the audit trail. */
export async function discardAttachment(tx: Tx, tenantId: string, id: string) {
  const [a] = await tx
    .update(attachments)
    .set({ deletedAt: new Date() })
    .where(and(eq(attachments.id, id), isNull(attachments.deletedAt)))
    .returning({ key: attachments.storageKey });
  if (a) await deleteObject(tenantId, a.key).catch(() => undefined);
  return Boolean(a);
}

/** A live attachment of exactly this entity (and field, when given), or null. */
export async function findAttachment(
  tx: Tx,
  id: string,
  entityType: string,
  fieldKey: string | null = null,
) {
  const [a] = await tx
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.id, id),
        eq(attachments.entityType, entityType),
        isNull(attachments.deletedAt),
        fieldKey === null ? isNull(attachments.fieldKey) : eq(attachments.fieldKey, fieldKey),
      ),
    )
    .limit(1);
  return a ?? null;
}

/** Live files of these entities with their decrypted names, oldest first. */
export async function filesFor(
  tx: Tx,
  tenantId: string,
  entityType: string,
  entityIds: string[],
  opts: { fieldFiles?: boolean } = {},
) {
  if (!entityIds.length) return [];
  const rows = await tx
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.entityType, entityType),
        inArray(attachments.entityId, entityIds),
        isNull(attachments.deletedAt),
        opts.fieldFiles ? sql`${attachments.fieldKey} is not null` : isNull(attachments.fieldKey),
      ),
    )
    .orderBy(asc(attachments.createdAt));
  return Promise.all(
    rows.map(async (a) => ({
      id: a.id,
      entityId: a.entityId,
      fieldKey: a.fieldKey,
      name: await decryptField(tx, tenantId, F.attachmentName, a.fileNameEnc),
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      createdAt: a.createdAt,
    })),
  );
}
