/**
 * M33 calendar sync: a member's private link carries only their own visits and follow-ups, with no
 * phone numbers (and, by default, no buyer names or task titles); reset, stop and the firm's switch
 * end old links; another firm's id in the token finds nothing; fetches are audited without the token.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { icsCalendar, icsEscape, icsFold } from "@/server/calendar/ics";
import type { TenantContext } from "@/server/context";
import { openCalendar } from "@/server/domain/calendar";
import { registry } from "@/server/ops/registry";
import type { MyCalendarData } from "@/server/queries/calendar";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const rows = (q: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(q, args)).rows as Record<string, unknown>[]);
const meta = { ip: "203.0.113.9", userAgent: "Calendar test", requestId: null };
const tokenOf = (url: string) => decodeURIComponent(new URL(url).pathname.split("/").pop()!);

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let buyer: string;

beforeAll(async () => {
  t = await buildTenant("Calendar");
  other = await buildTenant("CalendarOther");
  owner = t.ownerCtx;
  buyer = String(
    (
      await rows(
        "SELECT c.name FROM leads l JOIN contacts c ON c.id = l.contact_id WHERE l.id = $1",
        [t.leadId],
      )
    )[0]!.name,
  );
  await rows(
    `INSERT INTO site_visits (id, tenant_id, lead_id, agent_id, scheduled_at, status, pickup)
     VALUES (gen_random_uuid(), $1, $2, $3, now() + interval '1 day', 'confirmed', true)`,
    [t.tenantId, t.leadId, owner.userId],
  );
  await rows(
    `INSERT INTO tasks (id, tenant_id, lead_id, assignee_id, created_by, title, kind, due_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $3, 'Ask about the loan, call back', 'call', now() + interval '2 hours')`,
    [t.tenantId, t.leadId, owner.userId],
  );
});

describe("the calendar file", () => {
  it("escapes text and folds long lines without splitting a character", () => {
    expect(icsEscape("Visit; Tower A, 3\\4\nnext")).toBe("Visit\\; Tower A\\, 3\\\\4\\nnext");
    const long = `SUMMARY:${"₹".repeat(60)}`;
    const folded = icsFold(long);
    for (const line of folded.split("\r\n"))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(long);
    const cal = icsCalendar("Mine", []);
    expect(cal.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(cal.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});

describe("a member's calendar link", () => {
  let url = "";

  it("is made by the member, shown only to them, and audited without the token", async () => {
    // The shared fixtures already gave the owner a link; start from none.
    await call("calendar.stop", owner, {});
    const before = await call<MyCalendarData>("calendar.mine", owner, {});
    expect(before).toMatchObject({ firmOn: true, feed: null });
    url = (await call<{ url: string }>("calendar.make", owner, {})).url;
    expect(url).toMatch(/\/api\/calendar\/.+/);
    const mine = await call<MyCalendarData>("calendar.mine", owner, {});
    expect(mine.feed).toMatchObject({ url, includeTasks: true, details: "private" });
    const [a] = await rows(
      "SELECT action, after FROM audit_events WHERE tenant_id = $1 AND action = 'calendar.create'",
      [t.tenantId],
    );
    expect(a).toBeTruthy();
    expect(JSON.stringify(a)).not.toContain(tokenOf(url).split(".")[1]);
  });

  it("carries the member's visits and follow-ups, with no names, titles or phone numbers", async () => {
    const ics = (await openCalendar(tokenOf(url), "https://crm.example.com", meta))!;
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toMatch(/SUMMARY:Site visit/);
    expect(ics).toContain("SUMMARY:Call");
    expect(ics).toContain("TRIGGER:-PT30M");
    expect(ics).toContain("Pickup");
    expect(ics).toContain("https://crm.example.com/leads/");
    expect(ics).not.toContain(buyer);
    expect(ics).not.toMatch(/SUMMARY:Site visit with/);
    expect(ics).not.toContain("Ask about the loan");
    expect(ics).not.toMatch(/\+91|98\d{8}/);
  });

  it("shows first names and task titles when the member chooses, and can leave tasks out", async () => {
    await call("calendar.options", owner, { includeTasks: true, details: "names" });
    let ics = (await openCalendar(tokenOf(url), "https://crm.example.com", meta))!;
    expect(ics).toContain(`with ${buyer.split(" ")[0]}`);
    expect(ics).toContain("Call: Ask about the loan\\, call back");
    await call("calendar.options", owner, { includeTasks: false, details: "private" });
    ics = (await openCalendar(tokenOf(url), "https://crm.example.com", meta))!;
    expect(ics).not.toContain("SUMMARY:Call");
    expect(ics).toMatch(/SUMMARY:Site visit/);
  });

  it("counts fetches and audits them at most once an hour", async () => {
    const [f] = await rows(
      "SELECT fetch_count FROM calendar_feeds WHERE tenant_id = $1 AND revoked_at IS NULL",
      [t.tenantId],
    );
    expect(Number(f!.fetch_count)).toBe(3);
    const [n] = await rows(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND action = 'calendar.fetch'",
      [t.tenantId],
    );
    expect(n!.n).toBe(1);
  });

  it("finds nothing for a made-up token or another firm's id on this firm's secret", async () => {
    const secret = tokenOf(url).split(".")[1]!;
    expect(
      await openCalendar(`${other.tenantId}.${secret}`, "https://x.example.com", meta),
    ).toBeNull();
    expect(await openCalendar("not-a-token", "https://x.example.com", meta)).toBeNull();
    expect(
      await openCalendar(`${t.tenantId}.${"a".repeat(32)}`, "https://x.example.com", meta),
    ).toBeNull();
  });

  it("a fresh link stops the old one; stopping ends it", async () => {
    const fresh = (await call<{ url: string }>("calendar.make", owner, {})).url;
    expect(fresh).not.toBe(url);
    expect(await openCalendar(tokenOf(url), "https://x.example.com", meta)).toBeNull();
    expect(await openCalendar(tokenOf(fresh), "https://x.example.com", meta)).toContain(
      "VCALENDAR",
    );
    await call("calendar.stop", owner, {});
    expect(await openCalendar(tokenOf(fresh), "https://x.example.com", meta)).toBeNull();
    const acts = await rows(
      "SELECT action FROM audit_events WHERE tenant_id = $1 AND action IN ('calendar.reset','calendar.stop') ORDER BY at, id OFFSET 1",
      [t.tenantId],
    );
    expect(acts.map((r) => r.action).sort()).toEqual(["calendar.reset", "calendar.stop"]);
  });

  it("the firm's switch stops every link and blocks new ones", async () => {
    const u = (await call<{ url: string }>("calendar.make", owner, {})).url;
    const r = await call<{ linksStopped: number }>("calendar.setFirm", owner, { enabled: false });
    expect(r.linksStopped).toBe(1);
    expect(await openCalendar(tokenOf(u), "https://x.example.com", meta)).toBeNull();
    await expect(call("calendar.make", owner, {})).rejects.toThrow(/switched calendar links off/);
    expect(await call<MyCalendarData>("calendar.mine", owner, {})).toMatchObject({
      firmOn: false,
      feed: null,
    });
    await call("calendar.setFirm", owner, { enabled: true });
    const [a] = await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'settings.calendar' ORDER BY at, id LIMIT 1",
      [t.tenantId],
    );
    expect(a!.after).toMatchObject({ enabled: false, linksStopped: 1 });
  });
});
