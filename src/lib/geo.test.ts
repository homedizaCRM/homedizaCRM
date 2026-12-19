import { describe, expect, it } from "vitest";
import { mapLink, parseMapPin } from "./geo";

describe("parseMapPin", () => {
  it("reads plain coordinates and Google Maps links", () => {
    expect(parseMapPin("23.0896, 72.5951")).toEqual({ lat: 23.0896, lng: 72.5951 });
    expect(
      parseMapPin("https://www.google.com/maps/place/Motera/@23.1012345,72.5987654,15z/data=x"),
    ).toEqual({ lat: 23.101235, lng: 72.598765 });
    expect(parseMapPin("https://maps.google.com/?q=23.05,72.61")).toEqual({
      lat: 23.05,
      lng: 72.61,
    });
    expect(parseMapPin("https://www.google.com/maps/place/x/data=!3d23.0702!4d72.5171")).toEqual({
      lat: 23.0702,
      lng: 72.5171,
    });
  });

  it("rejects text and places outside India", () => {
    expect(parseMapPin("Motera, Ahmedabad")).toBeNull();
    expect(parseMapPin("51.5072, -0.1276")).toBeNull();
  });

  it("builds a map link", () => {
    expect(mapLink({ lat: 23.1, lng: 72.6 })).toBe(
      "https://www.google.com/maps/search/?api=1&query=23.1,72.6",
    );
  });
});
