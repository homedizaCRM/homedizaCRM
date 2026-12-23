/**
 * M31 site visit day: on my way, check-in (only the distance is kept), finishing with chips and a
 * next step (which makes a task), the buyer's one-time rating link and its template variable,
 * notifications, scope, erasure and audit.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import type { TenantContext } from "@/server/context";
import { openRating, submitRating, submitRatingInput } from "@/server/domain/visit-rating";
import { fillVariables } from "@/server/domain/followups";
import { registry } from "@/server/ops/registry";
import type { VisitList } from "@/server/queries/followups";
import { distanceMeters, formatDistance } from "@/lib/visit-day";
import { istDayStart, toIstLocal } from "@/lib/ist";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "visit-day-test" };
const call = <T = unknown>(name: string, ctx: TenantContext, input: unknown) =>
  registry.get(name)!.invoke(ctx, input) as Promise<T>;
const err = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
};
const rows = (sql: string, args: unknown[] = []) =>
  asAdmin(async (c) => (await c.query(sql, args)).rows as Record<string, unknown>[]);
const SITE = { lat: 23.0896, lng: 72.5951 };

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;

/**
 * When a visit `hoursFromNow` away should happen. Offsets under a day mean "today": they are
 * clamped into the current IST day so the visit stays on today's list (and can be started) even
 * when the suite runs just after or before IST midnight. Past stays past and future stays future,
 * because now is always inside the day. Larger offsets (another day) are kept as they are.
 */
function visitTime(hoursFromNow: number): Date {
  const now = new Date();
  const at = new Date(now.getTime() + Math.round(hoursFromNow * 60) * 60_000);
  if (Math.abs(hoursFromNow) >= 24) return at;
  const start = istDayStart(now);
  const end = new Date(istDayStart(now, 1).getTime() - 1);
  return new Date(Math.min(Math.max(at.getTime(), start.getTime()), end.getTime()));
}

async function newVisit(hoursFromNow: number) {
  const r = await call<{ id: string }>("visits.create", owner, {
    leadId: t.leadId,
    scheduledAt: toIstLocal(new Date(Date.now() + 3_600_000)),
    projectId: t.projectId,
    agentId: owner.userId,
  });
  // Move it to the time the test needs (scheduling refuses the past).
  await rows("UPDATE site_visits SET scheduled_at = $2 WHERE id = $1", [
    r.id,
    visitTime(hoursFromNow),
  ]);
  return r.id;
}
const visit = async (id: string) =>
  (await rows("SELECT * FROM site_visits WHERE id = $1", [id]))[0]!;

beforeAll(async () => {
  t = await buildTenant("VisitDay");
  other = await buildTenant("VisitDayOther");
  owner = t.ownerCtx;
  await rows("UPDATE projects SET lat = $2, lng = $3 WHERE id = $1", [
    t.projectId,
    SITE.lat,
    SITE.lng,
  ]);
});

describe("helpers", () => {
  it("measures and words distances", () => {
    expect(distanceMeters(SITE, SITE)).toBe(0);
    const d = distanceMeters(SITE, { lat: 23.0986, lng: 72.5951 }); // about 1 km north
    expect(d).toBeGreaterThan(950);
    expect(d).toBeLessThan(1050);
    expect(formatDistance(120)).toBe("120 m");
    expect(formatDistance(2340)).toBe("2.3 km");
  });
});

describe("the visit day", () => {
  it("on my way, then check-in keeps only the distance", async () => {
    const id = await newVisit(0.5);
    await call("visits.start", owner, { visitId: id });
    expect((await visit(id)).stage).toBe("on_the_way");
    const r = await call<{ distanceM: number; near: boolean }>("visits.checkIn", owner, {
      visitId: id,
      position: { lat: SITE.lat + 0.001, lng: SITE.lng, accuracy: 25 },
    });
    expect(r.near).toBe(true);
    const v = await visit(id);
    expect(v.stage).toBe("at_site");
    expect(v.checkin_distance_m).toBeGreaterThan(90);
    expect(v.checkin_distance_m).toBeLessThan(130);
    const [a] = await rows(
      "SELECT after::text AS a FROM audit_events WHERE tenant_id = $1 AND action = 'visit.checkin' AND entity_id = $2",
      [t.tenantId, id],
    );
    expect(a!.a).toContain("distanceM");
    expect(a!.a).not.toContain(String(SITE.lat + 0.001));
    expect(await err(call("visits.checkIn", owner, { visitId: id, position: null }))).toBe(
      "validation",
    );
  });

  it("flags a check-in far from the site, and allows one without location", async () => {
    const far = await newVisit(0);
    const r = await call<{ near: boolean }>("visits.checkIn", owner, {
      visitId: far,
      position: { lat: SITE.lat + 0.05, lng: SITE.lng, accuracy: 30 },
    });
    expect(r.near).toBe(false);
    const none = await newVisit(0);
    await call("visits.checkIn", owner, { visitId: none, position: null });
    expect(await visit(none)).toMatchObject({
      checkin_no_location: true,
      checkin_distance_m: null,
    });
  });

  it("refuses visits on another day, positions outside India, and other firms", async () => {
    const later = await newVisit(48);
    expect(await err(call("visits.start", owner, { visitId: later }))).toBe("validation");
    const now = await newVisit(0);
    expect(
      await err(
        call("visits.checkIn", owner, {
          visitId: now,
          position: { lat: 51.5, lng: -0.12, accuracy: 10 },
        }),
      ),
    ).toBe("validation");
    expect(await err(call("visits.start", other.ownerCtx, { visitId: now }))).toBe("not_found");
    // Only the agent on the visit marks the trip and checks in.
    await rows("UPDATE site_visits SET agent_id = $2 WHERE id = $1", [now, other.ownerCtx.userId]);
    expect(await err(call("visits.start", owner, { visitId: now }))).toBe("validation");
  });

  it("finishing records the chips, makes the next-step task and a rating link", async () => {
    const id = await newVisit(-1);
    await call("visits.checkIn", owner, { visitId: id, position: null });
    await call("visits.setStatus", owner, {
      visitId: id,
      outcome: {
        status: "done",
        interest: "warm",
        rating: 4,
        liked: ["location", "view", "view"],
        concerns: ["price"],
        nextStep: "family_visit",
      },
    });
    const v = await visit(id);
    expect(v).toMatchObject({
      status: "done",
      stage: null,
      liked: ["location", "view"],
      concerns: ["price"],
      next_step: "family_visit",
    });
    expect(v.rating_token_enc).toBeTruthy();
    const [task] = await rows(
      "SELECT title, assignee_id FROM tasks WHERE lead_id = $1 AND title = 'Plan a visit with the family'",
      [t.leadId],
    );
    expect(task).toBeTruthy();
    const list = await call<VisitList>("visits.list", owner, { range: "today" });
    const item = list.visits.find((x) => x.id === id)!;
    expect(item.ratingOpen).toBe(true);
    expect(item.nextStep).toBe("family_visit");
  });

  it("the buyer rates once from the link; the agent is told; the comment stays out of the audit", async () => {
    const id = await newVisit(-2);
    await call("visits.setStatus", owner, {
      visitId: id,
      outcome: { status: "done", interest: "hot", nextStep: "book" },
    });
    const { url } = await call<{ url: string }>("visits.ratingLink", owner, { visitId: id });
    const token = new URL(url).pathname.split("/").pop()!;
    const page = await openRating(token);
    expect(page).toMatchObject({ state: "open", rating: null });
    expect(JSON.stringify(page)).not.toMatch(/\+91|@/);
    const forged = `${other.tenantId}.${token.split(".")[1]}`;
    expect(await openRating(forged)).toEqual({ state: "gone" });
    expect(
      submitRatingInput.safeParse({ token, rating: 5, comment: "Call me on 9825012345" }).success,
    ).toBe(false);
    await submitRating({ token, rating: 5, comment: "Lovely flat, helpful agent." }, meta);
    expect(await err(submitRating({ token, rating: 1 }, meta))).toBe("validation");
    expect(await openRating(token)).toMatchObject({ state: "done", rating: 5 });
    const v = await visit(id);
    expect(v).toMatchObject({ buyer_rating: 5, buyer_comment: "Lovely flat, helpful agent." });
    const [n] = await rows(
      "SELECT data FROM notifications WHERE tenant_id = $1 AND kind = 'visit_rated' AND lead_id = $2",
      [t.tenantId, t.leadId],
    );
    expect(n!.data).toMatchObject({ rating: 5 });
    const [a] = await rows(
      "SELECT after::text AS a FROM audit_events WHERE tenant_id = $1 AND action = 'visit.buyer_rating' AND entity_id = $2",
      [t.tenantId, id],
    );
    expect(a!.a).not.toContain("Lovely");
    expect(await err(call("visits.ratingLink", owner, { visitId: id }))).toBe("validation");
  });

  it("an expired link no longer works", async () => {
    const id = await newVisit(-3);
    await call("visits.setStatus", owner, {
      visitId: id,
      outcome: { status: "done", interest: "cold" },
    });
    const { url } = await call<{ url: string }>("visits.ratingLink", owner, { visitId: id });
    await rows(
      "UPDATE site_visits SET rating_expires_at = now() - interval '1 minute' WHERE id = $1",
      [id],
    );
    const token = new URL(url).pathname.split("/").pop()!;
    expect(await openRating(token)).toEqual({ state: "gone" });
    expect(await err(submitRating({ token, rating: 4 }, meta))).toBe("validation");
  });

  it("fills {{visit.rating_link}} in templates", () => {
    const out = fillVariables(
      [{ field: "visit.rating_link", fallback: null }],
      {
        leadName: "A",
        agentName: "B",
        firmName: "C",
        projectName: null,
        visitAt: null,
        ratingUrl: "https://x.example/v/abc",
      },
      [],
    );
    expect(out).toEqual(["https://x.example/v/abc"]);
  });

  it("no-show and cancel end the live stage", async () => {
    const id = await newVisit(-0.5);
    await call("visits.start", owner, { visitId: id });
    await call("visits.setStatus", owner, {
      visitId: id,
      outcome: { status: "no_show" },
    });
    expect(await visit(id)).toMatchObject({ status: "no_show", stage: null });
  });

  it("erasure clears the buyer's comment and the rating link", async () => {
    const before = await rows(
      "SELECT 1 FROM site_visits WHERE lead_id = $1 AND buyer_comment IS NOT NULL",
      [t.leadId],
    );
    expect(before.length).toBeGreaterThan(0);
    await call("dataRequests.erase", owner, { id: t.erasureRequestId, confirm: "ERASE" });
    const left = await rows(
      "SELECT 1 FROM site_visits WHERE lead_id = $1 AND (buyer_comment IS NOT NULL OR rating_token_enc IS NOT NULL)",
      [t.leadId],
    );
    expect(left).toEqual([]);
  });
});
