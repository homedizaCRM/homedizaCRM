import "server-only";
import type { FeedDoc, FeedListing } from "@/server/domain/portal-listings";

/** XML text: escape markup and drop characters XML 1.0 does not allow. */
export function xmlText(v: string): string {
  return (
    v
      // Control characters other than tab, newline and carriage return.
      .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}

const el = (name: string, v: string | number | null | undefined) =>
  v === null || v === undefined || v === "" ? "" : `<${name}>${xmlText(String(v))}</${name}>`;

function listingXml(l: FeedListing): string {
  return [
    `<listing ref="${xmlText(l.ref)}" type="${l.kind === "rental" ? "rent" : "sale"}">`,
    el("headline", l.headline),
    el("description", l.description),
    el("propertyType", l.propertyType),
    el("bedrooms", l.bhk),
    el("carpetAreaSqft", l.carpetSqft),
    el("superAreaSqft", l.superSqft),
    el("floor", l.floor),
    el("totalFloors", l.totalFloors),
    el("facing", l.facing),
    el("furnishing", l.furnishing),
    el("ageYears", l.ageYears),
    el("parkings", l.parkings),
    l.kind === "rental"
      ? [
          el("rentMonthlyINR", l.rent),
          el("depositINR", l.deposit),
          el("maintenanceMonthlyINR", l.maintenance),
          el("availableFrom", l.availableFrom),
        ].join("")
      : el("priceINR", l.price),
    `<location>${el("society", l.society)}${el("locality", l.locality)}${el("city", l.city)}${
      l.lat !== null && l.lng !== null ? `${el("lat", l.lat)}${el("lng", l.lng)}` : ""
    }</location>`,
    `<photos>${l.photos.map((u) => el("photo", u)).join("")}</photos>`,
    el("updatedAt", l.updatedAt.toISOString()),
    `</listing>`,
  ].join("");
}

/** The Homediza listing feed, version 1. One format for every portal; fields are documented in the README. */
export function feedXml(d: FeedDoc): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<feed version="1" generatedAt="${d.generatedAt.toISOString()}">`,
    `<agency>${el("name", d.firm)}${el("feedName", d.feed)}<contact>${el("name", d.contact.name)}${el(
      "phone",
      d.contact.phone,
    )}</contact></agency>`,
    `<listings count="${d.listings.length}">`,
    ...d.listings.map(listingXml),
    `</listings>`,
    `</feed>`,
    "",
  ].join("\n");
}

export function feedJson(d: FeedDoc) {
  return {
    version: 1,
    generatedAt: d.generatedAt.toISOString(),
    agency: { name: d.firm, feedName: d.feed, contact: d.contact },
    listings: d.listings.map((l) => ({
      ...l,
      type: l.kind === "rental" ? "rent" : "sale",
      updatedAt: l.updatedAt.toISOString(),
    })),
  };
}
