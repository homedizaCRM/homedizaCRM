import { describe, expect, it } from "vitest";
import { pgConnection } from "./pg-connection";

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
