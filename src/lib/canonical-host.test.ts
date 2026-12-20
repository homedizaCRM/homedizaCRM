import { describe, expect, it } from "vitest";
import { canonicalOrigin, canonicalRedirect } from "./canonical-host";

const env = { APP_ENV: "demo", APP_URL: "https://crm.example.in" };
const u = (s: string) => new URL(s);

describe("canonical host for sign-in pages", () => {
  it("sends sign-in pages on another address to APP_URL, keeping path and query", () => {
    expect(canonicalRedirect(env, "GET", u("https://site.vercel.app/sign-in?next=%2Fleads"))).toBe(
      "https://crm.example.in/sign-in?next=%2Fleads",
    );
    expect(canonicalRedirect(env, "GET", u("https://site.vercel.app/invite/abc"))).toBe(
      "https://crm.example.in/invite/abc",
    );
  });

  it("leaves the right address, other pages, posts and local development alone", () => {
    expect(canonicalRedirect(env, "GET", u("https://crm.example.in/sign-in"))).toBeNull();
    expect(canonicalRedirect(env, "GET", u("https://site.vercel.app/leads"))).toBeNull();
    expect(canonicalRedirect(env, "POST", u("https://site.vercel.app/sign-in"))).toBeNull();
    expect(canonicalRedirect(env, "GET", u("https://site.vercel.app/sign-inside"))).toBeNull();
    expect(
      canonicalRedirect({ ...env, APP_ENV: "development" }, "GET", u("http://127.0.0.1/sign-in")),
    ).toBeNull();
  });

  it("falls back to Vercel's production domain and ignores a broken APP_URL", () => {
    expect(canonicalOrigin({ VERCEL_PROJECT_PRODUCTION_URL: "crm.example.in" })).toBe(
      "https://crm.example.in",
    );
    expect(canonicalOrigin({ APP_URL: "not a url" })).toBeNull();
    expect(canonicalOrigin({})).toBeNull();
  });
});
