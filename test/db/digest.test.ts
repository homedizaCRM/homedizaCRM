/**
 * M32 morning digest: counts in the member's own scope, one email a day with no buyer names or
 * contact details, the member's and the firm's switches, the morning window, pruning and audit.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import {
  buildDigest,
  digestDue,
  digestEmail,
  pruneDigests,
  sendDigests,
} from "@/server/domain/digest";
import { registry } from "@/server/ops/registry";
import type { MyDigestData } from "@/server/queries/digest";
import { isEmptyDigest, type DigestCounts } from "@/lib/digest";
import { asAdmin, readOutbox } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const rows = (q: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(q, args)).rows as Record<string, unknown>[]);
const DAY = 86_400_000;

let t: TenantWorld;
let owner: TenantContext;
const mailsTo = async (to: string) =>
  (await readOutbox()).filter((e) => e.kind === "email" && e.to.toLowerCase() === to.toLowerCase());

beforeAll(async () => {
  t = await buildTenant("Digest");
  owner = t.ownerCtx;
  const uid = owner.userId;
  // Something on today for the owner: a visit (with pickup), a follow-up due and one overdue.
  await rows(
    `INSERT INTO site_visits (id, tenant_id, lead_id, agent_id, scheduled_at, status, pickup)
     VALUES (gen_random_uuid(), $1, $2, $3, date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' + interval '23 hours', 'confirmed', true)`,
    [t.tenantId, t.leadId, uid],
  );
  for (const [title, due] of [
    [
      "Call about the price",
      "date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' + interval '23 hours 30 minutes'",
    ],
    ["Send the brochure", "now() - interval '2 days'"],
  ] as const)
    await rows(
      `INSERT INTO tasks (id, tenant_id, lead_id, assignee_id, created_by, title, due_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $3, $4, ${due})`,
      [t.tenantId, t.leadId, uid, title],
    );
});

describe("the digest", () => {
  it("counts the member's own day and, for managers, the team's", async () => {
    const d = await withTenant({ tenantId: t.tenantId }, (tx) => buildDigest(tx, owner));
    expect(d.counts.visits).toBe(1);
    expect(d.counts.pickups).toBe(1);
    expect(d.counts.tasksToday).toBeGreaterThanOrEqual(1);
    expect(d.counts.overdue).toBeGreaterThanOrEqual(1);
    expect(d.counts.team).toBeDefined();
    expect(d.counts.team!.visitsToday).toBeGreaterThanOrEqual(1);
    expect(d.firstVisit).not.toBeNull();
    expect(isEmptyDigest(d.counts)).toBe(false);
  });

  it("writes an email with counts and a link, never buyer names or numbers", () => {
    const counts: DigestCounts = {
      visits: 2,
      pickups: 1,
      tasksToday: 3,
      overdue: 1,
      waiting: 0,
      hotQuiet: 2,
      wentCold: 0,
      paymentsDue: 1,
      paymentsOverdue: 0,
      team: {
        newLeads: 4,
        visitsDone: 3,
        noShows: 1,
        bookings: 1,
        bookingValuePaise: "1200000000",
        visitsToday: 5,
        overdueTasks: 2,
      },
    };
    const m = digestEmail(
      {
        day: "2026-12-23",
        counts,
        firstVisit: { at: new Date("2026-12-23T05:30:00Z"), project: "Sample Heights" },
      },
      "Sample Realty",
      "https://crm.example.com/today",
    );
    expect(m.subject).toBe("Your day: 2 visits, 4 follow-ups · 23 Dec 2026");
    expect(m.text).toContain("2 site visits today, first at 11:00 am (Sample Heights), 1 pickup");
    expect(m.text).toContain("2 hot leads not touched in 3+ days");
    expect(m.text).toContain("1 booking (₹1.2 Cr)");
    expect(m.text).toContain("https://crm.example.com/today");
  });

  it("sends once a day to members who want it, and records the run", async () => {
    const before = (await mailsTo(t.ownerEmail)).length;
    const r = await sendDigests(t.tenantId);
    expect(r.looked).toBeGreaterThanOrEqual(1);
    const mails = await mailsTo(t.ownerEmail);
    expect(mails.length).toBe(before + 1);
    const mail = mails.at(-1)!;
    expect(mail.subject).toMatch(/^Your day: 1 visit/);
    expect(mail.text).not.toContain(`${t.marker} Buyer`);
    expect(mail.text).not.toMatch(/\+91|@/);
    // A second run the same morning sends nothing more.
    await sendDigests(t.tenantId);
    expect((await mailsTo(t.ownerEmail)).length).toBe(before + 1);
    const [row] = await rows(
      "SELECT status, counts FROM daily_digests WHERE tenant_id = $1 AND user_id = $2 AND status = 'sent' AND day = (now() AT TIME ZONE 'Asia/Kolkata')::date",
      [t.tenantId, owner.userId],
    );
    expect(row).toMatchObject({ status: "sent" });
    const audit = await rows(
      "SELECT 1 FROM audit_events WHERE tenant_id = $1 AND action = 'digest.run'",
      [t.tenantId],
    );
    expect(audit.length).toBeGreaterThan(0);
  });

  it("respects the member's switch and the firm's switch, and audits both", async () => {
    await call("digest.setMine", owner, { email: false });
    const tomorrow = new Date(Date.now() + DAY);
    const before = (await mailsTo(t.ownerEmail)).length;
    await sendDigests(t.tenantId, tomorrow);
    expect((await mailsTo(t.ownerEmail)).length).toBe(before);
    const mine = await call<MyDigestData>("digest.mine", owner, {});
    expect(mine.email).toBe(false);
    expect(mine.preview.text).toContain("Good morning");
    await call("digest.setMine", owner, { email: true });
    await call("digest.setFirm", owner, { enabled: false });
    await sendDigests(t.tenantId, new Date(Date.now() + 2 * DAY));
    expect((await mailsTo(t.ownerEmail)).length).toBe(before);
    await call("digest.setFirm", owner, { enabled: true });
    const audits = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND action IN ('digest.preference', 'settings.digest')",
      [t.tenantId],
    );
    expect(audits.length).toBe(4);
  });

  it("sends only in the morning window (7:30 to 11 am IST)", () => {
    expect(digestDue(new Date("2026-12-23T01:59:00Z"))).toBe(false); // 7:29 am IST
    expect(digestDue(new Date("2026-12-23T02:00:00Z"))).toBe(true); // 7:30 am IST
    expect(digestDue(new Date("2026-12-23T05:29:00Z"))).toBe(true); // 10:59 am IST
    expect(digestDue(new Date("2026-12-23T05:30:00Z"))).toBe(false); // 11:00 am IST
  });

  it("prunes rows after 90 days", async () => {
    await rows(
      "INSERT INTO daily_digests (id, tenant_id, user_id, day, status) VALUES (gen_random_uuid(), $1, $2, '2020-01-01', 'empty')",
      [t.tenantId, owner.userId],
    );
    const gone = await withTenant({ tenantId: t.tenantId }, (tx) => pruneDigests(tx));
    expect(gone.length).toBeGreaterThanOrEqual(1);
  });

  it("refuses rows that break the shape", async () => {
    await expect(
      rows(
        "INSERT INTO daily_digests (id, tenant_id, user_id, day, status, sent_at) VALUES (gen_random_uuid(), $1, $2, '2031-01-01', 'empty', now())",
        [t.tenantId, owner.userId],
      ),
    ).rejects.toThrow();
  });
});
