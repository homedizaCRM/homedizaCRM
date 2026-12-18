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

export function pgConnection(url: string, caCert = process.env.DATABASE_CA_CERT): PgConnection {
  const ca = caCert?.replace(/\\n/g, "\n").trim();
  if (!ca) return { connectionString: url };
  const u = new URL(url);
  for (const k of ["sslmode", "ssl", "sslcert", "sslkey", "sslrootcert", "uselibpqcompat"])
    u.searchParams.delete(k);
  return {
    connectionString: u.toString(),
    ssl: { ca: [...rootCertificates, ca], rejectUnauthorized: true },
  };
}
