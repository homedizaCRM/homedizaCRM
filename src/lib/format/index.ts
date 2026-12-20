/**
 * India display formats. Money is stored as paise (bigint). Never format money by hand.
 *   formatINR(9_600_000_00n)      -> "₹96 L"
 *   formatINR(18_500_000_00n)     -> "₹1.85 Cr"
 *   formatPerSqft(4_938_00n)      -> "₹4,938 / sq ft"
 *   formatPriceRange(a, b)        -> "₹1.85 – 2.72 Cr"
 *   formatDate(d)                 -> "18 Dec 2026" (Asia/Kolkata)
 */
export const TZ = "Asia/Kolkata";
const LAKH = 100_000;
const CRORE = 10_000_000;

const groupIN = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const groupIN2 = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export type Paise = bigint | number;

/** Paise to rupees as a JS number. Safe for display of amounts below ~9e13 rupees. */
export const rupees = (p: Paise) => Number(p) / 100;

function trim(n: number) {
  return n.toFixed(2).replace(/\.?0+$/, "");
}

type Unit = "Cr" | "L" | "";
function unitOf(r: number): Unit {
  if (Math.abs(r) >= CRORE) return "Cr";
  if (Math.abs(r) >= LAKH) return "L";
  return "";
}
function scaled(r: number, u: Unit) {
  if (u === "Cr") return trim(r / CRORE);
  if (u === "L") return trim(r / LAKH);
  return groupIN.format(Math.round(r));
}

/** Compact price: ₹4,938 · ₹96 L · ₹1.85 Cr */
export function formatINR(p: Paise): string {
  const r = rupees(p);
  const u = unitOf(r);
  return u ? `₹${scaled(r, u)} ${u}` : `₹${scaled(r, u)}`;
}

/** Full amount with Indian grouping, for invoices: ₹1,85,00,000 or ₹1,85,00,000.50 */
export function formatINRFull(p: Paise, opts: { paise?: boolean } = {}): string {
  const r = rupees(p);
  return `₹${opts.paise ? groupIN2.format(r) : groupIN.format(Math.round(r))}`;
}

/** Price range in the site's style: "₹1.85 – 2.72 Cr", "₹96 L – 1.2 Cr", or a single price. */
export function formatPriceRange(
  min: Paise | null | undefined,
  max: Paise | null | undefined,
): string {
  if (min == null && max == null) return "Price on request";
  if (min == null) return `Up to ${formatINR(max!)}`;
  if (max == null || Number(min) === Number(max)) return formatINR(min);
  const a = rupees(min);
  const b = rupees(max);
  const ua = unitOf(a);
  const ub = unitOf(b);
  if (ua === ub && ua) return `₹${scaled(a, ua)} – ${scaled(b, ub)} ${ub}`;
  return `${formatINR(min)} – ${formatINR(max).replace("₹", "")}`;
}

/** Monthly rent with Indian grouping: "₹25,000 / month". */
export function formatRent(p: Paise): string {
  return `${formatINRFull(p)} / month`;
}

/** A monthly-rent range: "₹25,000 – 40,000 / month", "Up to ₹40,000 / month". */
export function formatRentRange(
  min: Paise | null | undefined,
  max: Paise | null | undefined,
): string {
  if (min == null && max == null) return "Rent on request";
  if (min == null) return `Up to ${formatRent(max!)}`;
  if (max == null || Number(min) === Number(max)) return formatRent(min);
  return `${formatINRFull(min)} – ${formatINRFull(max).replace("₹", "")} / month`;
}

/** A lead's budget: a monthly-rent range for people looking to rent, a price range otherwise. */
export function formatBudget(
  min: Paise | null | undefined,
  max: Paise | null | undefined,
  purpose: string | null | undefined,
): string {
  return purpose === "rent" ? formatRentRange(min, max) : formatPriceRange(min, max);
}

/** "₹5,993 / sq ft" */
export function formatPerSqft(p: Paise): string {
  return `₹${groupIN.format(Math.round(rupees(p)))} / sq ft`;
}

/** Rate from a total price and an area: paise per sq ft. */
export function perSqft(totalPaise: Paise, sqft: number): bigint {
  if (!sqft) return 0n;
  return BigInt(Math.round(Number(totalPaise) / sqft));
}

export function formatArea(sqft: number): string {
  return `${groupIN.format(Math.round(sqft))} sq ft`;
}

export function formatNumber(n: number): string {
  return groupIN.format(n);
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const timeFmt = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: TZ,
});

/** "18 Dec 2026" */
export function formatDate(d: Date | string | number): string {
  // Built from the IST calendar date so month names never vary by ICU version ("Sep", not "Sept").
  const [y, m, day] = istDateKey(d).split("-").map(Number) as [number, number, number];
  return `${day} ${MONTHS[m - 1]} ${y}`;
}

/** "3:30 pm" */
export function formatTime(d: Date | string | number): string {
  return timeFmt.format(new Date(d));
}

/** "18 Dec 2026, 3:30 pm" */
export function formatDateTime(d: Date | string | number): string {
  return `${formatDate(d)}, ${formatTime(d)}`;
}

/** Calendar date (YYYY-MM-DD) of an instant in India. */
/** "2026-12" → "December 2026". */
export function formatMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function istDateKey(d: Date | string | number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(d));
  return parts;
}

/** Indian financial year label (April–March): 18 Dec 2026 -> "2026-27", 10 Feb 2027 -> "2026-27". */
export function financialYear(d: Date | string | number): string {
  const [y, m] = istDateKey(d).split("-").map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** "2 BHK", "2, 3 BHK" */
export function formatBhk(bhk: readonly number[]): string {
  if (!bhk.length) return "";
  const sorted = [...bhk].sort((a, b) => a - b);
  return `${sorted.join(", ")} BHK`;
}

/**
 * Parse an amount typed the Indian way into paise: "96 L", "96 lakh", "1.85 Cr", "1,85,00,000",
 * "₹45000", "2.5cr". Returns null when it isn't a positive amount.
 */
export function parseINR(input: string): bigint | null {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/[₹,\s]/g, "")
    .replace(/^rs\.?/, "");
  const m = /^(\d+(?:\.\d+)?)(cr|crore|crores|l|lac|lacs|lakh|lakhs|k)?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  const mult = m[2]?.startsWith("c")
    ? CRORE
    : m[2]?.startsWith("l")
      ? LAKH
      : m[2] === "k"
        ? 1_000
        : 1;
  const r = Math.round(n * mult * 100);
  return Number.isFinite(r) && r > 0 ? BigInt(r) : null;
}
