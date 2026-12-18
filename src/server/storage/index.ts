import "server-only";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "@/server/env";
import { uuidv7 } from "@/lib/uuid";

/**
 * Private file storage for documents and voice notes.
 *
 * - Object keys are always `tenant/<tenantId>/<entity>/<uuid>`. The tenant id comes from the
 *   server context, never from the client, and no file name or PII goes into the key.
 * - Uploads stream through the app so type and size are checked before the object exists.
 * - Reads are 60-second presigned GET URLs, issued only after a policy check (see the files route).
 * - S3 objects are written with SSE-KMS (encryption context = tenant) where configured.
 */
export const PRESIGN_SECONDS = 60;

export type StoredObject = { key: string };

export function storageEnabled(): boolean {
  return env().STORAGE_PROVIDER !== "none";
}

export function objectKey(tenantId: string, entity: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error("bad tenant id");
  if (!/^[a-z_]+$/.test(entity)) throw new Error("bad entity");
  return `tenant/${tenantId}/${entity}/${uuidv7()}`;
}

/** Guard: a key must belong to the tenant asking for it. */
export function assertTenantKey(tenantId: string, key: string) {
  if (!key.startsWith(`tenant/${tenantId}/`) || key.includes(".."))
    throw new Error("storage key outside tenant");
}

let client: S3Client | undefined;
function s3(): S3Client {
  const e = env();
  client ??= new S3Client({
    region: e.S3_REGION ?? e.AWS_REGION,
    endpoint: e.S3_ENDPOINT,
    forcePathStyle: e.S3_FORCE_PATH_STYLE,
    credentials:
      e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY
        ? { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY }
        : undefined,
  });
  return client;
}

function diskPath(key: string): string {
  const root = path.resolve(env().STORAGE_DISK_DIR);
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("storage key outside root");
  return full;
}

export async function putObject(
  tenantId: string,
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<void> {
  assertTenantKey(tenantId, key);
  const e = env();
  if (e.STORAGE_PROVIDER === "disk") {
    const p = diskPath(key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, body);
    return;
  }
  if (e.STORAGE_PROVIDER !== "s3") throw new Error("storage disabled");
  const sse =
    e.S3_SSE === "aws:kms"
      ? {
          ServerSideEncryption: "aws:kms" as const,
          SSEKMSKeyId: e.S3_KMS_KEY_ID,
          SSEKMSEncryptionContext: Buffer.from(JSON.stringify({ tenant: tenantId })).toString(
            "base64",
          ),
        }
      : e.S3_SSE === "AES256"
        ? { ServerSideEncryption: "AES256" as const }
        : {};
  await s3().send(
    new PutObjectCommand({
      Bucket: e.S3_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
      ...sse,
    }),
  );
}

export async function deleteObject(tenantId: string, key: string): Promise<void> {
  assertTenantKey(tenantId, key);
  const e = env();
  if (e.STORAGE_PROVIDER === "disk") {
    await rm(diskPath(key), { force: true });
    return;
  }
  if (e.STORAGE_PROVIDER !== "s3") return;
  await s3().send(new DeleteObjectCommand({ Bucket: e.S3_BUCKET, Key: key }));
}

export type ReadGrant =
  { kind: "redirect"; url: string } | { kind: "bytes"; body: Uint8Array; contentType: string };

/**
 * Access to one object, for a caller that has already passed the policy check and written the
 * audit event. S3: a presigned URL valid for 60 seconds. Disk (dev/test): the bytes.
 */
export async function grantRead(
  tenantId: string,
  key: string,
  opts: { contentType: string; download: boolean },
): Promise<ReadGrant> {
  assertTenantKey(tenantId, key);
  const e = env();
  if (e.STORAGE_PROVIDER === "disk") {
    return { kind: "bytes", body: await readFile(diskPath(key)), contentType: opts.contentType };
  }
  if (e.STORAGE_PROVIDER !== "s3") throw new Error("storage disabled");
  const url = await getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: e.S3_BUCKET,
      Key: key,
      ResponseContentType: opts.contentType,
      ResponseContentDisposition: opts.download ? "attachment" : "inline",
      ResponseCacheControl: "private, no-store",
    }),
    { expiresIn: PRESIGN_SECONDS },
  );
  return { kind: "redirect", url };
}
