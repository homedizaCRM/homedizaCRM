/**
 * Connection settings shared by the app, the worker and the scripts.
 *
 * When DATABASE_CA_CERT (PEM, or a provider name such as "supabase") is set, TLS is required and the server certificate is verified
 * against it (Supabase: Project Settings → Database → SSL certificate). Any sslmode in the URL is
 * removed, because node-postgres lets URL options override the ssl object. The public root CAs
 * are trusted as well, since a provider's pooler may present a publicly issued certificate.
 */
import { X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import { KNOWN_DATABASE_CAS } from "./known-cas";

export type PgConnection = {
  connectionString: string;
  ssl?: { ca: string[]; rejectUnauthorized: true };
};

const PEM_BLOCK =
  /-+\s*BEGIN\s+(?:TRUSTED\s+|X509\s+)?CERTIFICATE\s*-+([\s\S]*?)-+\s*END\s+(?:TRUSTED\s+|X509\s+)?CERTIFICATE\s*-+/gi;

function toPem(base64Body: string): string | undefined {
  const body = base64Body.replace(/[^A-Za-z0-9+/=]/g, "");
  if (body.length < 200) return undefined;
  try {
    new X509Certificate(Buffer.from(body, "base64"));
  } catch {
    return undefined;
  }
  const lines = body.match(/.{1,64}/g) ?? [];
  return ["-----BEGIN CERTIFICATE-----", ...lines, "-----END CERTIFICATE-----"].join("\n");
}

/**
 * Rebuild a PEM certificate however it was pasted: real or "\n" newlines, Windows line endings,
 * spaces, all on one line, dashes changed by an editor, or the base64 body without the BEGIN/END
 * lines. A provider name from known-cas (e.g. "supabase") stands for its public CA. Every block must parse as an X.509 certificate. Returns undefined otherwise.
 */
export function normalizePem(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const source = KNOWN_DATABASE_CAS[text.trim().toLowerCase()] ?? text;
  const cleaned = source
    .replace(/\\r\\n|\\n/g, "\n")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/^\uFEFF/, "");
  const blocks = [...cleaned.matchAll(PEM_BLOCK)].map((m) => m[1] ?? "");
  const pems = (blocks.length > 0 ? blocks : [cleaned]).map(toPem);
  if (pems.length === 0 || pems.some((p) => !p)) return undefined;
  return pems.join("\n");
}

/** What a rejected certificate looked like, without echoing its contents. */
export function describeCertText(text: string | undefined): string {
  if (!text?.trim()) return "it is empty";
  const hasBegin = /BEGIN/i.test(text);
  const lines = text.split(/\r?\n/).length;
  const parts = [
    `${text.length} characters on ${lines} line(s), ${hasBegin ? "with" : "without"} a BEGIN line`,
  ];
  // Only the PEM labels (e.g. "PUBLIC KEY"), sizes and parser messages; never the contents.
  const labels = [...text.matchAll(/BEGIN\s+([A-Z0-9 ]{1,40}?)\s*-/gi)].map((m) => m[1]);
  if (labels.length > 0) parts.push(`labels: ${labels.join(", ")}`);
  const blocks = [...text.matchAll(/-+\s*BEGIN[^-]*-+([\s\S]*?)-+\s*END/gi)].map((m) => m[1] ?? "");
  blocks.forEach((b, i) => {
    const body = b.replace(/[^A-Za-z0-9+/=]/g, "");
    const der = Buffer.from(body, "base64");
    let parse = "parses";
    try {
      new X509Certificate(der);
    } catch (e) {
      parse = `does not parse (${e instanceof Error ? e.message : "unknown"})`;
    }
    parts.push(`block ${i + 1}: ${body.length} base64 chars, ${der.length} bytes, ${parse}`);
  });
  return parts.join("; ");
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
