import { describe, expect, it } from "vitest";
import { normalizePem, pgConnection } from "./pg-connection";

const PEM = "-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----";

describe("pgConnection", () => {
  it("leaves local URLs alone without a CA", () => {
    expect(pgConnection("postgres://a:b@localhost:5432/db", "")).toEqual({
      connectionString: "postgres://a:b@localhost:5432/db",
    });
  });

  it("verifies TLS with the provider CA plus public roots and strips URL ssl options", () => {
    const c = pgConnection(
      "postgres://a:b@db.example.com:6543/postgres?sslmode=require&application_name=x",
      PEM,
    );
    expect(c.connectionString).toBe(
      "postgres://a:b@db.example.com:6543/postgres?application_name=x",
    );
    expect(c.ssl?.rejectUnauthorized).toBe(true);
    expect(c.ssl?.ca.at(-1)).toBe("-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----");
    expect(c.ssl?.ca.length).toBeGreaterThan(1);
  });
});

describe("normalizePem", () => {
  const body = "A".repeat(100);
  const expected = `-----BEGIN CERTIFICATE-----\n${"A".repeat(64)}\n${"A".repeat(36)}\n-----END CERTIFICATE-----`;
  it("accepts newlines, escaped newlines, spaces or a single line", () => {
    expect(normalizePem(`-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`)).toBe(
      expected,
    );
    expect(normalizePem(`-----BEGIN CERTIFICATE-----\\n${body}\\n-----END CERTIFICATE-----`)).toBe(
      expected,
    );
    expect(
      normalizePem(
        `-----BEGIN CERTIFICATE----- ${body.slice(0, 50)} ${body.slice(50)} -----END CERTIFICATE-----`,
      ),
    ).toBe(expected);
  });
  it("rejects text without a certificate", () => {
    expect(normalizePem("not a cert")).toBeUndefined();
    expect(normalizePem("")).toBeUndefined();
  });
});
