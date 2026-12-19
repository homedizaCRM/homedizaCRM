/**
 * Read a map pin from what people paste: "23.0896, 72.5951", a Google Maps link with "@lat,lng",
 * "q=lat,lng", "ll=lat,lng" or "!3dLAT!4dLNG". Only India's bounding box is accepted.
 */
export type LatLng = { lat: number; lng: number };

const inIndia = (p: LatLng) => p.lat >= 6 && p.lat <= 38 && p.lng >= 68 && p.lng <= 98;
const round = (n: number) => Math.round(n * 1e6) / 1e6;

export function parseMapPin(input: string): LatLng | null {
  const s = decodeURIComponent(input.trim()).slice(0, 2000);
  const num = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
  const patterns = [
    new RegExp(String.raw`!3d${num}!4d${num}`),
    new RegExp(String.raw`@${num},\s*${num}`),
    new RegExp(String.raw`[?&](?:q|ll|query|destination)=${num},\s*${num}`),
    new RegExp(String.raw`^${num}\s*,\s*${num}$`),
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (!m) continue;
    const p = { lat: round(Number(m[1])), lng: round(Number(m[2])) };
    if (Number.isFinite(p.lat) && Number.isFinite(p.lng) && inIndia(p)) return p;
  }
  return null;
}

/** A link that opens the pin in the visitor's map app. */
export const mapLink = (p: LatLng) =>
  `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
