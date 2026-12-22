/**
 * M30 portal listing feed: writing listings (no contact details, no Aadhaar), photos, going live,
 * feeds made by admins only, what the public feed holds (live, available, with photos; no owner
 * details or flat numbers; prices hidden on request), feed photos, revoking, erasure, and audit.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { loadTenantContext, type TenantContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import {
  feedPhoto,
  openFeed,
  pauseOwnerListings,
  type FeedDoc,
} from "@/server/domain/portal-listings";
import { feedJson, feedXml } from "@/server/feeds/render";
import { registry } from "@/server/ops/registry";
import type { PortalOverview, UnitListing } from "@/server/queries/portal-listings";
import { hasContactDetails } from "@/lib/portal-listings";
import { asAdmin } from "../helpers";
import { buildTenant, type TenantWorld } from "../isolation/fixtures";

const meta = { ip: "127.0.0.1", userAgent: "vitest", requestId: "portal-test" };
const APP = "http://localhost:3000";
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
const jpeg = () =>
  new File(
    [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2])],
    "a.jpg",
    {
      type: "image/jpeg",
    },
  );
const tokenOf = (url: string) => new URL(url).pathname.split("/").pop()!;

let t: TenantWorld;
let other: TenantWorld;
let owner: TenantContext;
let agent: TenantContext;
let resaleId: string;
let rentalId: string;
let token: string;
let rentalToken: string;

beforeAll(async () => {
  t = await buildTenant("Portal");
  other = await buildTenant("PortalOther");
  owner = t.ownerCtx;
  agent = (await loadTenantContext(
    t.tenantId,
    { userId: t.agentUserId, userName: "Agent", email: "agent@example.com", sessionId: "s" },
    meta,
  ))!;
  resaleId = (
    await call<{ id: string }>("units.save", owner, {
      unitId: null,
      unit: {
        listingKind: "resale",
        unitNumber: "B-704",
        propertyType: "apartment",
        bhk: 3,
        floor: 7,
        society: "Shanti Heights",
        locality: "Motera",
        city: "Ahmedabad",
        price: "95 L",
      },
    })
  ).id;
  rentalId = (
    await call<{ id: string }>("units.save", owner, {
      unitId: null,
      unit: {
        listingKind: "rental",
        unitNumber: "C-12",
        propertyType: "apartment",
        bhk: 2,
        locality: "Chandkheda",
        rent: "22000",
        ownerId: t.ownerContactId,
      },
    })
  ).id;
});

describe("contact details check", () => {
  it("spots phones and emails, not prices or areas", () => {
    expect(hasContactDetails("Call 98250 12345 now")).toBe(true);
    expect(hasContactDetails("+91-9825012345")).toBe(true);
    expect(hasContactDetails("mail me at a.b@example.com")).toBe(true);
    expect(hasContactDetails("3 BHK, 1450 sq ft, 95 L, 7th floor")).toBe(false);
    expect(hasContactDetails("Built 2015, 2 parkings, 24x7 security")).toBe(false);
  });
});

describe("listings", () => {
  it("an agent writes a listing; refs count up; project flats are refused", async () => {
    const a = await call<{ ref: string }>("portalListings.save", agent, {
      unitId: resaleId,
      headline: "Sunny 3 BHK near the stadium",
      description: "East facing, 7th floor, two parkings & a big balcony.",
    });
    const b = await call<{ ref: string }>("portalListings.save", agent, {
      unitId: rentalId,
      headline: "2 BHK for rent in Chandkheda",
    });
    expect(a.ref).toMatch(/^HZ-\d{4}$/);
    expect(Number(b.ref.slice(3))).toBe(Number(a.ref.slice(3)) + 1);
    expect(
      await err(call("portalListings.save", owner, { unitId: t.unitId, headline: "Project flat" })),
    ).toBe("validation");
    const [audit] = await rows(
      "SELECT after FROM audit_events WHERE tenant_id = $1 AND action = 'portal_listing.create' AND entity_id = $2",
      [t.tenantId, resaleId],
    );
    expect(audit!.after).toMatchObject({
      headline: "Sunny 3 BHK near the stadium",
      status: "draft",
    });
  });

  it("refuses phone numbers, emails and Aadhaar numbers in the text", async () => {
    for (const headline of ["Call 9825012345", "Write to me@example.com", "ID 2345 6789 0123"])
      expect(await err(call("portalListings.save", agent, { unitId: resaleId, headline }))).toBe(
        "validation",
      );
    expect(
      await err(
        call("portalListings.save", agent, {
          unitId: resaleId,
          headline: "Fine",
          description: "WhatsApp 98250 12345",
        }),
      ),
    ).toBe("validation");
  });

  it("needs a photo and an available home to go live", async () => {
    expect(
      await err(call("portalListings.status", agent, { unitId: resaleId, status: "live" })),
    ).toBe("validation");
    expect(
      await err(
        call("portalListings.photo.upload", agent, {
          unitId: resaleId,
          file: new File([new TextEncoder().encode("%PDF-1.4 x")], "x.pdf", {
            type: "application/pdf",
          }),
        }),
      ),
    ).toBe("validation");
    const p1 = await call<{ id: string }>("portalListings.photo.upload", agent, {
      unitId: resaleId,
      file: jpeg(),
    });
    const p2 = await call<{ id: string }>("portalListings.photo.upload", agent, {
      unitId: resaleId,
      file: jpeg(),
    });
    await call("portalListings.photo.cover", agent, { photoId: p2.id });
    const card = await call<UnitListing>("portalListings.forUnit", agent, { unitId: resaleId });
    expect(card.photos.map((p) => p.id)).toEqual([p2.id, p1.id]);
    expect(card.listing!.block).toBe("draft");
    await call("portalListings.status", agent, { unitId: resaleId, status: "live" });
    const after = await call<UnitListing>("portalListings.forUnit", agent, { unitId: resaleId });
    expect(after.listing!.status).toBe("live");
    expect(after.listing!.block).toBeNull();
    const [a] = await rows(
      "SELECT 1 FROM audit_events WHERE tenant_id = $1 AND action = 'portal_listing.publish' AND entity_id = $2",
      [t.tenantId, resaleId],
    );
    expect(a).toBeTruthy();
  });

  it("another firm cannot touch these listings", async () => {
    expect(
      await err(
        call("portalListings.save", other.ownerCtx, { unitId: resaleId, headline: "Mine now" }),
      ),
    ).toBe("not_found");
    expect(await err(call("portalListings.forUnit", other.ownerCtx, { unitId: resaleId }))).toBe(
      "not_found",
    );
  });
});

describe("feeds", () => {
  it("only firm admins make feeds; the link and number are not in the audit", async () => {
    const input = {
      portal: "99acres",
      name: "99acres resale",
      kinds: ["resale"],
      contactName: "Sales desk",
      contactPhone: "98250 11111",
    };
    expect(await err(call("listingFeeds.create", agent, input))).toBe("forbidden");
    const f = await call<{ id: string; url: string }>("listingFeeds.create", owner, input);
    token = tokenOf(f.url);
    rentalToken = tokenOf(
      (
        await call<{ url: string }>("listingFeeds.create", owner, {
          ...input,
          portal: "nobroker",
          name: "Rentals",
          kinds: ["rental"],
        })
      ).url,
    );
    const [a] = await rows(
      "SELECT after::text AS a FROM audit_events WHERE tenant_id = $1 AND action = 'listing_feed.create' AND entity_id = $2",
      [t.tenantId, f.id],
    );
    expect(a!.a).not.toContain(token.split(".")[1]);
    expect(a!.a).not.toContain("9825011111");
    expect(a!.a).toContain("98XXXXXX11");
    const ov = await call<PortalOverview>("portalListings.overview", owner, {});
    expect(ov.feeds!.find((x) => x.id === f.id)!.url).toBe(f.url);
    expect((await call<PortalOverview>("portalListings.overview", agent, {})).feeds).toBeNull();
  });

  it("the feed holds live, available homes with photos, and nothing about the owner", async () => {
    const d = (await openFeed(token, APP, meta)) as FeedDoc;
    expect(d.contact).toEqual({ name: "Sales desk", phone: "+919825011111" });
    expect(d.listings.map((l) => l.headline)).toEqual(["Sunny 3 BHK near the stadium"]);
    const l = d.listings[0]!;
    expect(l).toMatchObject({
      kind: "resale",
      bhk: 3,
      floor: 7,
      price: 9_500_000,
      society: "Shanti Heights",
    });
    expect(l.photos).toHaveLength(2);
    expect(l.photos[0]).toContain(`/api/feeds/${token}/photo/`);
    const xml = feedXml(d);
    expect(xml).toContain(`<listing ref="${l.ref}" type="sale">`);
    expect(xml).toContain("two parkings &amp; a big balcony");
    expect(xml).not.toContain("B-704");
    expect(JSON.stringify(feedJson(d))).not.toContain("B-704");
    // The rental has no photo and is a draft: the rental feed is empty.
    const rentHeads = (await openFeed(rentalToken, APP, meta))!.listings.map((x) => x.headline);
    expect(rentHeads).not.toContain("2 BHK for rent in Chandkheda");
    // Hidden price.
    await call("portalListings.save", agent, {
      unitId: resaleId,
      headline: "Sunny 3 BHK near the stadium",
      description: "East facing, 7th floor, two parkings & a big balcony.",
      showPrice: false,
    });
    expect((await openFeed(token, APP, meta))!.listings[0]!.price).toBeNull();
  });

  it("serves feed photos only for listings it carries; audits fetches once an hour", async () => {
    const d = (await openFeed(token, APP, meta))!;
    const photoId = d.listings[0]!.photos[0]!.split("/").pop()!;
    expect(await feedPhoto(token, photoId)).toMatchObject({ id: photoId, tenantId: t.tenantId });
    expect(await feedPhoto(rentalToken, photoId)).toBeNull();
    const forged = `${other.tenantId}.${token.split(".")[1]}`;
    expect(await feedPhoto(forged, photoId)).toBeNull();
    expect(await openFeed(forged, APP, meta)).toBeNull();
    const fetches = await rows(
      "SELECT 1 FROM audit_events WHERE tenant_id = $1 AND action = 'listing_feed.fetch'",
      [t.tenantId],
    );
    expect(fetches.length).toBe(2); // one per feed so far, not one per fetch
  });

  it("a sold home or a paused listing drops out of the feed", async () => {
    await call("units.setStatus", owner, { unitId: resaleId, status: "sold" });
    expect((await openFeed(token, APP, meta))!.listings).toEqual([]);
    const card = await call<UnitListing>("portalListings.forUnit", agent, { unitId: resaleId });
    expect(card.listing!.block).toBe("unavailable");
    await call("units.setStatus", owner, { unitId: resaleId, status: "available" });
    expect((await openFeed(token, APP, meta))!.listings).toHaveLength(1);
    await call("portalListings.status", agent, { unitId: resaleId, status: "paused" });
    expect((await openFeed(token, APP, meta))!.listings).toEqual([]);
    await call("portalListings.status", agent, { unitId: resaleId, status: "live" });
  });

  it("a switched-off feed stops working", async () => {
    const ov = await call<PortalOverview>("portalListings.overview", owner, {});
    const f = ov.feeds!.find((x) => x.url.includes(token))!;
    expect(f.listings).toBe(1);
    await call("listingFeeds.revoke", owner, { id: f.id });
    expect(await openFeed(token, APP, meta)).toBeNull();
    const photo = (await rows("SELECT id FROM listing_photos WHERE unit_id = $1", [resaleId]))[0]!;
    expect(await feedPhoto(token, photo.id as string)).toBeNull();
  });

  it("erasing an owner takes their homes off the portals", async () => {
    await call("portalListings.photo.upload", agent, { unitId: rentalId, file: jpeg() });
    await call("portalListings.status", agent, { unitId: rentalId, status: "live" });
    const heads = async () =>
      (await openFeed(rentalToken, APP, meta))!.listings.map((x) => x.headline);
    expect(await heads()).toContain("2 BHK for rent in Chandkheda");
    const n = await withTenant({ tenantId: t.tenantId }, (tx) =>
      pauseOwnerListings(tx, t.ownerContactId),
    );
    expect(n).toBeGreaterThanOrEqual(1);
    expect(await heads()).toEqual([]);
  });

  it("deleting a home removes its listing and photos", async () => {
    const id = (
      await call<{ id: string }>("units.save", owner, {
        unitId: null,
        unit: {
          listingKind: "resale",
          unitNumber: "Z-1",
          propertyType: "apartment",
          locality: "X",
        },
      })
    ).id;
    await call("portalListings.save", agent, { unitId: id, headline: "Short-lived" });
    await call("portalListings.photo.upload", agent, { unitId: id, file: jpeg() });
    await call("units.delete", owner, { unitId: id });
    expect(await rows("SELECT 1 FROM portal_listings WHERE unit_id = $1", [id])).toEqual([]);
    expect(await rows("SELECT 1 FROM listing_photos WHERE unit_id = $1", [id])).toEqual([]);
  });
});
