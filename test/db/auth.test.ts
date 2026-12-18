import { afterAll, describe, expect, it } from "vitest";
import { auth } from "@/server/auth";
import { closePools } from "@/server/db/client";
import { asAdmin, lastOtpFor } from "../helpers";

afterAll(closePools);

async function signIn(email: string) {
  await auth().api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const otp = await lastOtpFor(email);
  return auth().api.signInEmailOTP({ body: { email, otp } });
}

describe("Better Auth with encrypted identity", () => {
  it("signs a new user in with email OTP and never stores the email in plaintext", async () => {
    const email = `Asha.${Date.now()}@Example.com`;
    const res = await signIn(email);
    expect(res.user.email).toBe(email.toLowerCase());
    const row = await asAdmin(
      async (c) => (await c.query("SELECT * FROM users WHERE id = $1", [res.user.id])).rows[0],
    );
    expect(JSON.stringify(row)).not.toContain(email.toLowerCase());
    expect(row.email_enc).toMatch(/^v1\./);
    const verifs = await asAdmin(
      async (c) => (await c.query("SELECT identifier FROM auth_verifications")).rows,
    );
    for (const v of verifs) expect(v.identifier).not.toContain("@");
  });

  it("finds the same user again on the next sign-in", async () => {
    const email = `ravi.${Date.now()}@example.com`;
    const a = await signIn(email);
    const b = await signIn(email);
    expect(b.user.id).toBe(a.user.id);
  });

  it("rejects a wrong OTP", async () => {
    const email = `wrong.${Date.now()}@example.com`;
    await auth().api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    await expect(auth().api.signInEmailOTP({ body: { email, otp: "000000" } })).rejects.toThrow();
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
            "SELECT action, ip, user_agent FROM audit_events WHERE tenant_id = $1 AND action = 'auth.sign_in'",
            [t.tenantId],
          )
        ).rows,
    );
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });
});

describe("OTP send limits", () => {
  it("sends at most 5 codes per email per 10 minutes, silently", async () => {
    const { readOutbox } = await import("../helpers");
    const email = `limit.${Date.now()}@example.com`;
    for (let i = 0; i < 7; i++)
      await auth().api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const sent = (await readOutbox()).filter((e) => e.to === email);
    expect(sent).toHaveLength(5);
  });
});
