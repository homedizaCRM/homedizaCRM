/**
 * Brokerage and GST invoice arithmetic, in integer paise. Shared by the server, the PDF and the
 * screens so every total agrees.
 */
import { splitGst } from "./gst";

/** Brokerage on an agreement value: rate in basis points (2 % = 200), rounded to the rupee. */
export function commissionFor(agreementPaise: bigint, bps: number): bigint {
  const raw = (agreementPaise * BigInt(bps) + 5000n) / 10000n;
  return ((raw + 50n) / 100n) * 100n;
}

export type InvoiceTotals = {
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  totalPaise: bigint;
};

export function invoiceTotals(
  lines: readonly { amountPaise: bigint }[],
  gstBps: number,
  supplierState: string,
  placeOfSupply: string,
): InvoiceTotals {
  const taxablePaise = lines.reduce((s, l) => s + l.amountPaise, 0n);
  const g = splitGst(taxablePaise, gstBps, supplierState, placeOfSupply);
  return {
    taxablePaise,
    cgstPaise: g.cgst,
    sgstPaise: g.sgst,
    igstPaise: g.igst,
    totalPaise: taxablePaise + g.cgst + g.sgst + g.igst,
  };
}

/** "HDZ/2026-27/0001": at most 16 characters, as GST rules require. */
export function invoiceNumber(prefix: string, fy: string, seq: number): string {
  return `${prefix}/${fy}/${String(seq).padStart(4, "0")}`;
}

/** Up to 3 characters, so PREFIX/2026-27/0001 stays within 16. */
export const INVOICE_PREFIX = /^[A-Z0-9]{1,3}$/;

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n]!;
  return [TENS[Math.floor(n / 10)], ONES[n % 10]].filter(Boolean).join(" ");
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", r ? belowHundred(r) : ""].filter(Boolean).join(" ");
}

/** Indian numbering in words: 1,86,35,000 -> "One Crore Eighty Six Lakh Thirty Five Thousand". */
function rupeeWords(n: bigint): string {
  if (n === 0n) return "Zero";
  const crore = n / 1_00_00_000n;
  let rest = Number(n % 1_00_00_000n);
  const parts: string[] = [];
  if (crore > 0n) parts.push(`${rupeeWords(crore)} Crore`);
  const lakh = Math.floor(rest / 1_00_000);
  rest %= 1_00_000;
  const thousand = Math.floor(rest / 1000);
  rest %= 1000;
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(" ");
}

/** "Rupees One Lakh Twenty Thousand and Fifty Paise Only" for an invoice total. */
export function amountInWords(paise: bigint): string {
  const r = paise / 100n;
  const p = Number(paise % 100n);
  return `Rupees ${rupeeWords(r)}${p ? ` and ${belowHundred(p)} Paise` : ""} Only`;
}
