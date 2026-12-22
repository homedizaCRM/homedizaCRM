import { z } from "zod";
import { formatArea, formatPerSqft } from "./format";
import { formatBps, type PriceBreakdown } from "./pricing";

/** M26 cost sheets and quotes. */
export const QUOTE_STATUSES = ["open", "booked", "withdrawn"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** Gujarat defaults: registration fee 1 % of the agreement value, waived for women buyers. */
export const DEFAULT_REGISTRATION_BPS = 100;
export const QUOTE_VALID_DAYS = [7, 15, 30] as const;
/** How long after a quote's validity its public page keeps working. */
export const QUOTE_LINK_GRACE_DAYS = 30;
/** Quotes that never became a booking are deleted this long after they expire. */
export const QUOTE_KEEP_MONTHS = 24;
export const MAX_EXTRAS = 6;

const paise = z.string().regex(/^\d{1,15}$/);

/** What a quote stores: every line as it was quoted (amounts as strings of paise). */
export const quoteBreakdown = z.object({
  source: z.enum(["sheet", "price"]),
  basis: z.enum(["carpet", "super"]).nullable(),
  areaSqft: z.number().nullable(),
  ratePaise: paise.nullable(),
  floorRisePaise: paise,
  basicPaise: paise,
  charges: z.array(z.object({ label: z.string().max(60), amountPaise: paise })).max(20),
  discountPaise: paise,
  agreementPaise: paise,
  gstBps: z.number().int().min(0).max(2800),
  gstPaise: paise,
  stampDutyBps: z.number().int().min(0).max(1500),
  stampDutyPaise: paise,
  registrationBps: z.number().int().min(0).max(500),
  registrationPaise: paise,
  extras: z.array(z.object({ label: z.string().max(60), amountPaise: paise })).max(MAX_EXTRAS),
  totalPaise: paise,
});
export type QuoteBreakdown = z.output<typeof quoteBreakdown>;

export type QuoteOptions = {
  discountPaise: bigint;
  gstBps: number;
  stampDutyBps: number;
  registrationBps: number;
  extras: { label: string; amountPaise: bigint }[];
};

const div = (n: bigint, d: bigint) => (n + d / 2n) / d;
const rupee = (p: bigint) => div(p, 100n) * 100n;
const ofBps = (amount: bigint, bps: number) => rupee(div(amount * BigInt(bps), 10_000n));

/**
 * The cost sheet. The agreement value is the basic price plus charges, less any discount (taken off
 * the basic price, never below zero). GST, stamp duty and registration are on the agreement value;
 * extras (maintenance deposit, legal fees) are paid outside it.
 */
export function buildQuote(
  base:
    | { source: "sheet"; basis: "carpet" | "super"; price: PriceBreakdown }
    | { source: "price"; pricePaise: bigint },
  o: QuoteOptions,
): QuoteBreakdown {
  const sheet = base.source === "sheet" ? base.price : null;
  const basic = sheet ? sheet.basicPaise : base.source === "price" ? base.pricePaise : 0n;
  const charges = sheet ? sheet.charges : [];
  const discount = o.discountPaise > basic ? basic : o.discountPaise;
  const agreement = charges.reduce((s, c) => s + c.amountPaise, basic - discount);
  const gst = ofBps(agreement, o.gstBps);
  const stamp = ofBps(agreement, o.stampDutyBps);
  const reg = ofBps(agreement, o.registrationBps);
  const extras = o.extras.reduce((s, e) => s + e.amountPaise, 0n);
  const s = (v: bigint) => v.toString();
  return {
    source: base.source,
    basis: base.source === "sheet" ? base.basis : null,
    areaSqft: sheet ? sheet.areaSqft : null,
    ratePaise: sheet ? s(sheet.ratePaise) : null,
    floorRisePaise: s(sheet ? sheet.floorRisePaise : 0n),
    basicPaise: s(basic),
    charges: charges.map((c) => ({ label: c.label, amountPaise: s(c.amountPaise) })),
    discountPaise: s(discount),
    agreementPaise: s(agreement),
    gstBps: o.gstBps,
    gstPaise: s(gst),
    stampDutyBps: o.stampDutyBps,
    stampDutyPaise: s(stamp),
    registrationBps: o.registrationBps,
    registrationPaise: s(reg),
    extras: o.extras.map((e) => ({ label: e.label, amountPaise: s(e.amountPaise) })),
    totalPaise: s(agreement + gst + stamp + reg + extras),
  };
}

/** "QT/2026-27/0007". */
export const quoteNumber = (fy: string, seq: number) => `QT/${fy}/${String(seq).padStart(4, "0")}`;

export type CostLine = {
  label: string;
  amount: bigint;
  minus?: boolean;
  strong?: boolean;
  note?: string;
};

/** The lines of a cost sheet, in the order the buyer reads them. Shared by the page and the PDF. */
export function costSheetLines(
  b: QuoteBreakdown,
  t: (key: string, values?: Record<string, string>) => string,
): { lines: CostLine[]; total: bigint } {
  const n = (s: string) => BigInt(s);
  const lines: CostLine[] = [];
  if (b.source === "sheet" && b.areaSqft && b.ratePaise) {
    const values = {
      area: formatArea(b.areaSqft),
      basis: t(`basis.${b.basis ?? "carpet"}`),
      rate: formatPerSqft(n(b.ratePaise)),
      rise: formatPerSqft(n(b.floorRisePaise)),
    };
    lines.push({
      label: t("lines.basic"),
      amount: n(b.basicPaise),
      note:
        n(b.floorRisePaise) > 0n ? t("lines.basicNoteRise", values) : t("lines.basicNote", values),
    });
  } else lines.push({ label: t("lines.price"), amount: n(b.basicPaise) });
  if (n(b.discountPaise) > 0n)
    lines.push({ label: t("lines.discount"), amount: n(b.discountPaise), minus: true });
  for (const c of b.charges) lines.push({ label: c.label, amount: n(c.amountPaise) });
  lines.push({ label: t("lines.agreement"), amount: n(b.agreementPaise), strong: true });
  lines.push({
    label: t("lines.gst", { rate: formatBps(b.gstBps) }),
    amount: n(b.gstPaise),
    note: b.gstBps === 0 ? t("lines.gstNone") : undefined,
  });
  lines.push({
    label: t("lines.stampDuty", { rate: formatBps(b.stampDutyBps) }),
    amount: n(b.stampDutyPaise),
  });
  lines.push({
    label: t("lines.registration", { rate: formatBps(b.registrationBps) }),
    amount: n(b.registrationPaise),
    note: b.registrationBps === 0 ? t("lines.registrationWaived") : undefined,
  });
  for (const e of b.extras) lines.push({ label: e.label, amount: n(e.amountPaise) });
  return { lines, total: n(b.totalPaise) };
}
