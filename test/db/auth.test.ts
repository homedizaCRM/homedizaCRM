import { afterAll, describe, expect, it } from "vitest";
import { auth } from "@/server/auth";
import { closePools } from "@/server/db/client";
import { asAdmin, lastEmailFor, TEST_PASSWORD } from "../helpers";

afterAll(closePools);

const stamp = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const signUp = (email: string, password = TEST_PASSWORD) =>
  auth().api.signUpEmail({ body: { email, password, name: "Test User" } });
const signIn = (email: string, password = TEST_PASSWORD) =>
  auth().api.signInEmail({ body: { email, password } });

describe("Better Auth with encrypted identity", () => {
  it("signs a new user up with a password and never stores the email or password in plaintext", async () => {
    const email = `Asha.${stamp()}@Example.com`;
    const res = await signUp(email);
    expect(res.user.email).toBe(email.toLowerCase());
    const row = await asAdmin(
      async (c) => (await c.query("SELECT * FROM users WHERE id = $1", [res.user.id])).rows[0],
    );
    expect(JSON.stringify(row)).not.toContain(email.toLowerCase());
    expect(row.email_enc).toMatch(/^v1\./);
    const acct = await asAdmin(
      async (c) =>
        (
          await c.query(
            "SELECT password FROM auth_accounts WHERE user_id = $1 AND provider_id = 'credential'",
            [res.user.id],
          )
        ).rows[0],
    );
    expect(acct.password).toBeTruthy();
    expect(acct.password).not.toContain(TEST_PASSWORD);
  });

  it("signs the same user in again, with any capitalisation of the email", async () => {
    const email = `ravi.${stamp()}@example.com`;
    const a = await signUp(email);
    const b = await signIn(email.toUpperCase());
    expect(b.user.id).toBe(a.user.id);
  });

  it("rejects a wrong password, an unknown email and a short password", async () => {
    const email = `wrong.${stamp()}@example.com`;
    await signUp(email);
    await expect(signIn(email, "not-the-password")).rejects.toThrow();
    await expect(signIn(`nobody.${stamp()}@example.com`)).rejects.toThrow();
    await expect(signUp(`short.${stamp()}@example.com`, "short")).rejects.toThrow();
  });

  it("locks an email after 10 attempts in 15 minutes, even with the right password", async () => {
    const email = `brute.${stamp()}@example.com`;
    await signUp(email);
    for (let i = 0; i < 10; i++) await expect(signIn(email, `guess-number-${i}`)).rejects.toThrow();
    await expect(signIn(email)).rejects.toThrow(/too many/i);
  });
});

describe("password reset", () => {
  it("emails a single-use link; the new password works, the old one and old sessions stop", async () => {
    const email = `reset.${stamp()}@example.com`;
    const first = await signUp(email);
    await auth().api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
    const mail = await lastEmailFor(email);
    const token = mail?.text.match(/reset-password\/([A-Za-z0-9_-]+)/)?.[1];
    expect(token, "reset link in email").toBeTruthy();
    const next = "a-brand-new-passphrase";
    await auth().api.resetPassword({ body: { token: token!, newPassword: next } });
    await expect(signIn(email)).rejects.toThrow();
    expect((await signIn(email, next)).user.id).toBe(first.user.id);
    const old = await asAdmin(
      async (c) =>
        (
          await c.query("SELECT count(*)::int AS n FROM auth_sessions WHERE token = $1", [
            first.token,
          ])
        ).rows[0].n,
    );
    expect(old).toBe(0);
    await expect(
      auth().api.resetPassword({ body: { token: token!, newPassword: "yet-another-passphrase" } }),
    ).rejects.toThrow();
  });

  it("sends at most 3 reset emails per address per hour, silently, and none for unknown emails", async () => {
    const { readOutbox } = await import("../helpers");
    const email = `limit.${stamp()}@example.com`;
    await signUp(email);
    for (let i = 0; i < 5; i++)
      await auth().api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
    expect((await readOutbox()).filter((e) => e.to === email)).toHaveLength(3);
    const unknown = `ghost.${stamp()}@example.com`;
    await auth().api.requestPasswordReset({
      body: { email: unknown, redirectTo: "/reset-password" },
    });
    expect((await readOutbox()).filter((e) => e.to === unknown)).toHaveLength(0);
  });
});

describe("sign-in audit", () => {
  it("records auth.sign_in in every firm the user belongs to", async () => {
    const { buildTenant } = await import("../isolation/fixtures");
    const t = await buildTenant("SignIn");
    await signIn(t.ownerEmail);
    const rows = await asAdmin(
      async (c) =>
        (
          await c.query(
            "SELECT action FROM audit_events WHERE tenant_id = $1 AND action = 'auth.sign_in'",
            [t.tenantId],
          )
        ).rows,
    );
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });
});

describe("password reset audit", () => {
  it("records auth.password_reset in the user's firms", async () => {
    const { buildTenant } = await import("../isolation/fixtures");
    const t = await buildTenant("Reset");
    await auth().api.requestPasswordReset({
      body: { email: t.ownerEmail, redirectTo: "/reset-password" },
    });
    const token = (await lastEmailFor(t.ownerEmail))?.text.match(/reset-password\/([\w-]+)/)?.[1];
    await auth().api.resetPassword({
      body: { token: token!, newPassword: "audited-new-passphrase" },
    });
    const rows = await asAdmin(
      async (c) =>
        (
          await c.query(
            "SELECT action FROM audit_events WHERE tenant_id = $1 AND action = 'auth.password_reset'",
            [t.tenantId],
          )
        ).rows,
    );
    expect(rows).toHaveLength(1);
  });
});
