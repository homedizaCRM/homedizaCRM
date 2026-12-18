/**
 * Connection settings shared by the app, the worker and the scripts.
 *
 * When DATABASE_CA_CERT (PEM) is set, TLS is required and the server certificate is verified
 * against it (Supabase: Project Settings → Database → SSL certificate). Any sslmode in the URL is
 * removed, because node-postgres lets URL options override the ssl object. The public root CAs
 * are trusted as well, since a provider's pooler may present a publicly issued certificate.
 */
import { rootCertificates } from "node:tls";

export type PgConnection = {
  connectionString: string;
  ssl?: { ca: string[]; rejectUnauthorized: true };
};

/**
 * Rebuild a PEM certificate however it was pasted: real newlines, "\n" escapes, spaces, or all on
 * one line. Returns undefined when there is no certificate in the text.
 */
export function normalizePem(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const m = text
    .replace(/\\n/g, "\n")
    .match(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g);
  if (!m) return undefined;
  return m
    .map((block) => {
      const body = block
        .replace("-----BEGIN CERTIFICATE-----", "")
        .replace("-----END CERTIFICATE-----", "")
        .replace(/\s+/g, "");
      const lines = body.match(/.{1,64}/g) ?? [];
      return ["-----BEGIN CERTIFICATE-----", ...lines, "-----END CERTIFICATE-----"].join("\n");
    })
    .join("\n");
}

export function pgConnection(url: string, caCert = process.env.DATABASE_CA_CERT): PgConnection {
  const ca = normalizePem(caCert);
  if (!ca) return { connectionString: url };
  const u = new URL(url);
  for (const k of ["sslmode", "ssl", "sslcert", "sslkey", "sslrootcert", "uselibpqcompat"])
    u.searchParams.delete(k);
  return {
    connectionString: u.toString(),
    ssl: { ca: [...rootCertificates, ca], rejectUnauthorized: true },
  };
}
