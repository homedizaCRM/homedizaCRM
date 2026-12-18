import { X509Certificate } from "node:crypto";
import { describe, expect, it } from "vitest";
import { describeCertText, normalizePem, pgConnection } from "./pg-connection";

// Self-signed test certificate (no private key kept); stands in for a provider CA.
const BODY =
  "MIIBeDCCAR+gAwIBAgIUfRxt/GDP57LTbGWGILormZ467KwwCgYIKoZIzj0EAwIwEjEQMA4GA1UEAwwHVGVzdCBDQTAeFw0yNjEyMTgyMTA2MThaFw0zNjEyMTUyMTA2MThaMBIxEDAOBgNVBAMMB1Rlc3QgQ0EwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASTTeRqOEItAHuzQbb/w0twE0WEK4Iv0oMxlBxzkSjVlXXrdwcK2q5NUFpDuMpDRzWU1CbCecUihItUuDuhFspFo1MwUTAdBgNVHQ4EFgQUQVWckmu7lh0qqsQpVlYnYB/YHQwwHwYDVR0jBBgwFoAUQVWckmu7lh0qqsQpVlYnYB/YHQwwDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNHADBEAiALgBjTmYZ5WO7wNzefo55+OdFHYTuCJ/eEvmGNFe7NlAIgYee+aU1GW/ocFNXMHG6fP5LgTkcyNb4jRQzVQUtjJvU=";
const LINES = BODY.match(/.{1,64}/g) ?? [];
const EXPECTED = ["-----BEGIN CERTIFICATE-----", ...LINES, "-----END CERTIFICATE-----"].join("\n");

describe("pgConnection", () => {
  it("leaves local URLs alone without a CA", () => {
    expect(pgConnection("postgres://a:b@localhost:5432/db", "")).toEqual({
      connectionString: "postgres://a:b@localhost:5432/db",
    });
  });

  it("verifies TLS with the provider CA plus public roots and strips URL ssl options", () => {
    const c = pgConnection(
      "postgres://a:b@db.example.com:6543/postgres?sslmode=require&application_name=x",
      EXPECTED,
    );
    expect(c.connectionString).toBe(
      "postgres://a:b@db.example.com:6543/postgres?application_name=x",
    );
    expect(c.ssl?.rejectUnauthorized).toBe(true);
    expect(c.ssl?.ca.at(-1)).toBe(EXPECTED);
    expect(c.ssl?.ca.length).toBeGreaterThan(1);
  });
});

describe("normalizePem", () => {
  it("accepts the certificate however it was pasted", () => {
    const variants = [
      EXPECTED,
      EXPECTED.replace(/\n/g, "\r\n") + "\r\n",
      EXPECTED.replace(/\n/g, "\\n"),
      `-----BEGIN CERTIFICATE----- ${BODY} -----END CERTIFICATE-----`,
      EXPECTED.replace(/-----/g, "\u2014\u2014\u2014\u2014\u2014"),
      "\uFEFF" + EXPECTED,
      LINES.join("\n"),
    ];
    for (const v of variants) expect(normalizePem(v)).toBe(EXPECTED);
  });

  it("accepts a known provider name for its public CA", () => {
    const pem = normalizePem(" Supabase ");
    expect(pem).toMatch(/^-----BEGIN CERTIFICATE-----\n/);
    expect(new X509Certificate(pem ?? "").subject).toContain("CN=Supabase Root 2021 CA");
  });

  it("rejects text that is not a certificate", () => {
    expect(normalizePem("not a cert")).toBeUndefined();
    expect(normalizePem("")).toBeUndefined();
    expect(
      normalizePem(`-----BEGIN CERTIFICATE-----\n${"A".repeat(300)}\n-----END CERTIFICATE-----`),
    ).toBeUndefined();
  });

  it("describes rejected text without echoing it", () => {
    expect(describeCertText("")).toBe("it is empty");
    expect(describeCertText("secret-ish\ntext")).toBe(
      "15 characters on 2 line(s), without a BEGIN line",
    );
  });
});
