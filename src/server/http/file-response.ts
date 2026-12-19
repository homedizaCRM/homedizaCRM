import "server-only";
import { grantRead } from "@/server/storage";

/** Serve a stored file after the caller's policy check and audit: a 60 s presigned redirect (S3) or the bytes. */
export async function fileResponse(
  tenantId: string,
  a: { storageKey: string; contentType: string },
  download: boolean,
) {
  const grant = await grantRead(tenantId, a.storageKey, { contentType: a.contentType, download });
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (grant.kind === "redirect")
    return new Response(null, { status: 302, headers: { ...headers, Location: grant.url } });
  return new Response(Buffer.from(grant.body), {
    status: 200,
    headers: {
      ...headers,
      "Content-Type": grant.contentType,
      "Content-Disposition": download ? "attachment" : "inline",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
