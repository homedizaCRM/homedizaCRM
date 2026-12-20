import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { degrees, PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatDate, formatINRFull } from "@/lib/format";
import { GST_STATE_CODES } from "@/lib/gst";
import { amountInWords } from "@/lib/invoice";

/** Labels come from next-intl so the PDF follows the same copy as the app. */
export type PdfT = (key: string, values?: Record<string, string | number>) => string;

export type InvoicePdfData = {
  invoice: {
    number: string | null;
    status: string;
    invoiceDate: string | null;
    dueDate: string | null;
    billedName: string;
    billedGstin: string | null;
    billedStateCode: string;
    billedAddress: string | null;
    supplierGstin: string | null;
    supplierStateCode: string;
    placeOfSupply: string;
    sac: string;
    gstBps: number;
    taxablePaise: bigint;
    cgstPaise: bigint;
    sgstPaise: bigint;
    igstPaise: bigint;
    totalPaise: bigint;
    notes: string | null;
  };
  lines: { description: string; amountPaise: bigint }[];
  firm: {
    name: string;
    legalName: string | null;
    address: string | null;
    city: string | null;
    rera: string | null;
  };
};

export const BRAND = rgb(0x0b / 255, 0x3d / 255, 0x35 / 255);
export const MINT = rgb(0xef / 255, 0xf6 / 255, 0xf2 / 255);
export const INK = rgb(0x1f / 255, 0x29 / 255, 0x37 / 255);
export const MUTED = rgb(0x6b / 255, 0x72 / 255, 0x80 / 255);
export const LINE = rgb(0xe5 / 255, 0xe7 / 255, 0xeb / 255);

const FONT_DIR = path.join(process.cwd(), "src/server/pdf/fonts");
let fontCache: Promise<[Buffer, Buffer]> | null = null;
export const fonts = () =>
  (fontCache ??= Promise.all([
    readFile(path.join(FONT_DIR, "Poppins-Regular.ttf")),
    readFile(path.join(FONT_DIR, "Poppins-SemiBold.ttf")),
  ]));

/** Split text into lines that fit `width` at `size`. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        if (line) out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

const state = (code: string) => `${GST_STATE_CODES[code] ?? code} (${code})`;
const pct = (bps: number) => `${(bps / 100).toString()}%`;

/** A GST tax invoice for brokerage, A4, in Poppins (which carries the ₹ sign). */
export async function renderInvoicePdf(d: InvoicePdfData, t: PdfT): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [regBytes, boldBytes] = await fonts();
  const reg = await doc.embedFont(regBytes, { subset: true });
  const bold = await doc.embedFont(boldBytes, { subset: true });
  const inv = d.invoice;
  doc.setTitle(inv.number ?? t("draftTitle"));
  doc.setCreator("HomedizaCRM");
  doc.setProducer("HomedizaCRM");

  const page: PDFPage = doc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const M = 44;
  const right = width - M;
  const text = (s: string, x: number, y: number, size = 9.5, font = reg, color = INK) =>
    page.drawText(s, { x, y, size, font, color });
  const textRight = (s: string, x: number, y: number, size = 9.5, font = reg, color = INK) =>
    page.drawText(s, { x: x - font.widthOfTextAtSize(s, size), y, size, font, color });

  // Header band
  page.drawRectangle({ x: 0, y: height - 110, width, height: 110, color: BRAND });
  const firmName = d.firm.legalName || d.firm.name;
  page.drawText(firmName, { x: M, y: height - 52, size: 17, font: bold, color: rgb(1, 1, 1) });
  const firmLines = [
    d.firm.address &&
    d.firm.city &&
    d.firm.address.toLowerCase().includes(d.firm.city.toLowerCase())
      ? d.firm.address
      : [d.firm.address, d.firm.city].filter(Boolean).join(", "),
    inv.supplierGstin ? t("gstin", { value: inv.supplierGstin }) : "",
    d.firm.rera ? t("rera", { value: d.firm.rera }) : "",
  ].filter(Boolean);
  firmLines.forEach((l, i) =>
    page.drawText(l, {
      x: M,
      y: height - 70 - i * 12,
      size: 8.5,
      font: reg,
      color: rgb(0xa7 / 255, 0xd7 / 255, 0xc2 / 255),
    }),
  );
  const title = inv.gstBps > 0 ? t("taxInvoice") : t("invoice");
  page.drawText(title, {
    x: right - bold.widthOfTextAtSize(title, 15),
    y: height - 52,
    size: 15,
    font: bold,
    color: rgb(1, 1, 1),
  });
  const num = inv.number ?? t("draft");
  page.drawText(num, {
    x: right - reg.widthOfTextAtSize(num, 10),
    y: height - 70,
    size: 10,
    font: reg,
    color: rgb(1, 1, 1),
  });

  // Meta + bill to
  let y = height - 145;
  text(t("billTo"), M, y, 8, bold, MUTED);
  text(t("details"), 340, y, 8, bold, MUTED);
  y -= 16;
  text(inv.billedName, M, y, 11, bold);
  const meta: [string, string][] = [
    [t("invoiceDate"), inv.invoiceDate ? formatDate(inv.invoiceDate) : "—"],
    ...(inv.dueDate ? ([[t("dueDate"), formatDate(inv.dueDate)]] as [string, string][]) : []),
    [t("placeOfSupply"), state(inv.placeOfSupply)],
    [t("sac"), inv.sac],
  ];
  meta.forEach(([k, v], i) => {
    text(k, 340, y - i * 14, 9, reg, MUTED);
    textRight(v, right, y - i * 14, 9, bold);
  });
  let by = y - 14;
  for (const l of [
    ...(inv.billedAddress ? wrap(inv.billedAddress, reg, 9, 260) : []),
    t("state", { value: state(inv.billedStateCode) }),
    ...(inv.billedGstin ? [t("gstin", { value: inv.billedGstin })] : []),
  ]) {
    text(l, M, by, 9, reg, MUTED);
    by -= 12;
  }
  y = Math.min(by, y - meta.length * 14) - 22;

  // Lines table
  page.drawRectangle({ x: M, y: y - 6, width: right - M, height: 22, color: MINT });
  text("#", M + 8, y + 1, 8.5, bold, BRAND);
  text(t("description"), M + 30, y + 1, 8.5, bold, BRAND);
  textRight(t("amount"), right - 8, y + 1, 8.5, bold, BRAND);
  y -= 26;
  d.lines.forEach((l, i) => {
    const rows = wrap(l.description, reg, 9.5, right - M - 170);
    text(String(i + 1), M + 8, y, 9.5);
    rows.forEach((r, j) => text(r, M + 30, y - j * 13, 9.5));
    textRight(formatINRFull(l.amountPaise, { paise: true }), right - 8, y, 9.5, bold);
    y -= rows.length * 13 + 8;
    page.drawLine({
      start: { x: M, y: y + 4 },
      end: { x: right, y: y + 4 },
      color: LINE,
      thickness: 0.7,
    });
    y -= 6;
  });

  // Totals
  const totals: [string, bigint][] = [[t("taxable"), inv.taxablePaise]];
  if (inv.igstPaise > 0n) totals.push([t("igst", { rate: pct(inv.gstBps) }), inv.igstPaise]);
  if (inv.cgstPaise > 0n || inv.sgstPaise > 0n) {
    totals.push([t("cgst", { rate: pct(inv.gstBps / 2) }), inv.cgstPaise]);
    totals.push([t("sgst", { rate: pct(inv.gstBps / 2) }), inv.sgstPaise]);
  }
  y -= 6;
  for (const [k, v] of totals) {
    text(k, 340, y, 9.5, reg, MUTED);
    textRight(formatINRFull(v, { paise: true }), right - 8, y, 9.5);
    y -= 15;
  }
  y -= 12;
  page.drawRectangle({ x: 330, y: y - 8, width: right - 330, height: 26, color: BRAND });
  text(t("total"), 340, y + 1, 10.5, bold, rgb(1, 1, 1));
  textRight(
    formatINRFull(inv.totalPaise, { paise: true }),
    right - 8,
    y + 1,
    11,
    bold,
    rgb(1, 1, 1),
  );
  y -= 34;

  text(t("inWords"), M, y, 8, bold, MUTED);
  y -= 13;
  for (const l of wrap(amountInWords(inv.totalPaise), reg, 9.5, right - M)) {
    text(l, M, y, 9.5);
    y -= 13;
  }
  if (inv.notes) {
    y -= 10;
    text(t("notes"), M, y, 8, bold, MUTED);
    y -= 13;
    for (const l of wrap(inv.notes, reg, 9, right - M)) {
      text(l, M, y, 9, reg, MUTED);
      y -= 12;
    }
  }

  // Signature + footer
  textRight(t("forFirm", { name: firmName }), right, 140, 9, bold);
  page.drawLine({ start: { x: right - 160, y: 96 }, end: { x: right, y: 96 }, color: LINE });
  textRight(t("signatory"), right, 84, 8.5, reg, MUTED);
  text(t("footer"), M, 40, 7.5, reg, MUTED);

  if (inv.status === "draft" || inv.status === "cancelled") {
    const mark = inv.status === "draft" ? t("draft") : t("cancelled");
    const size = 72;
    page.drawText(mark.toUpperCase(), {
      x: width / 2 - bold.widthOfTextAtSize(mark.toUpperCase(), size) / 2 + 40,
      y: height / 2 - 120,
      size,
      font: bold,
      color: rgb(0.9, 0.3, 0.3),
      opacity: 0.12,
      rotate: degrees(35),
    });
  }
  return doc.save();
}
