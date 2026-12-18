/**
 * Origin the browser loads presigned file URLs from, for the CSP media-src directive. Pure so the
 * proxy (which builds the CSP) can use it with process.env.
 */
export function storageOrigin(e: Record<string, string | undefined>): string | null {
  if (e.STORAGE_PROVIDER !== "s3" || !e.S3_BUCKET) return null;
  try {
    if (e.S3_ENDPOINT) {
      const u = new URL(e.S3_ENDPOINT);
      return e.S3_FORCE_PATH_STYLE === "true"
        ? u.origin
        : `${u.protocol}//${e.S3_BUCKET}.${u.host}`;
    }
  } catch {
    return null;
  }
  const region = e.S3_REGION ?? e.AWS_REGION ?? "ap-south-1";
  return `https://${e.S3_BUCKET}.s3.${region}.amazonaws.com`;
}
