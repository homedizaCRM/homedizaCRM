import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import { formatArea, formatDate, formatINRFull } from "@/lib/format";
import { costSheetLines } from "@/lib/quotes";
import type { QuoteView } from "@/server/domain/quotes";
import { BRAND, fonts, INK, LINE, MINT, MUTED, wrap, type PdfT } from "./invoice";

export type QuotePdfData = {
  quote: QuoteView;
  buyerName: string;
  agentName: string | null;
  firm: { name: string; legalName: string | null; address: string | null; city: string | null };
  /** Who downloaded it and when (IST), printed in the footer. */
  by: string;
  at: string;
};

/**
 * A cost sheet, A4 and one page: the flat, every line of the price and the all-in total, valid till
 * a date. It is an estimate for the buyer, not a demand or an allotment; the footer says so.
 */
export async function renderQuotePdf(d: QuotePdfData, t: PdfT): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [regBytes, boldBytes] = await fonts();
  const reg = await doc.embedFont(regBytes, { subset: true });
  const bold = await doc.embedFont(boldBytes, { subset: true });
  doc.setTitle(`${t("pdf.title")} ${d.quote.number}`);
  doc.setCreator("HomedizaCRM");
  doc.setProducer("HomedizaCRM");

  const W = 595.28;
  const H = 841.89;
  const M = 44;
  const right = W - M;
  const page = doc.addPage([W, H]);
  const text = (s: string, x: number, y: number, size = 10, font: PDFFont = reg, color = INK) =>
    page.drawText(s, { x, y, size, font, color });
  const textRight = (
    s: string,
    x: number,
    y: number,
    size = 10,
    font: PDFFont = reg,
    color = INK,
  ) => text(s, x - font.widthOfTextAtSize(s, size), y, size, font, color);

  const q = d.quote;
  page.drawRectangle({ x: 0, y: H - 100, width: W, height: 100, color: BRAND });
  text(d.firm.legalName || d.firm.name, M, H - 50, 17, bold, rgb(1, 1, 1));
  const addr = [d.firm.address, d.firm.city].filter(Boolean).join(", ");
  if (addr) text(addr, M, H - 68, 8.5, reg, rgb(0xa7 / 255, 0xd7 / 255, 0xc2 / 255));
  textRight(t("pdf.title"), right, H - 50, 15, bold, rgb(1, 1, 1));
  textRight(q.number, right, H - 68, 8.5, reg, rgb(1, 1, 1));

  let y = H - 136;
  text(t("pdf.for", { name: d.buyerName }), M, y, 15, bold, BRAND);
  textRight(t("pdf.validTill", { date: formatDate(q.validTill) }), right, y, 10, bold, BRAND);
  y -= 18;
  const u = q.unit;
  const flat = [u.projectName ?? u.society, [u.towerName, u.unitNumber].filter(Boolean).join(" · ")]
    .filter(Boolean)
    .join(" · ");
  if (flat) {
    text(flat, M, y, 10.5, reg, INK);
    y -= 14;
  }
  const facts = [
    u.bhk ? t("bhk", { n: u.bhk }) : null,
    u.carpetSqft ? t("detail.carpet", { area: formatArea(u.carpetSqft) }) : null,
    u.superSqft ? t("detail.super", { area: formatArea(u.superSqft) }) : null,
    u.floor !== null ? t("pdf.floor", { n: u.floor }) : null,
    u.reraNumber ? t("pdf.rera", { n: u.reraNumber }) : null,
    t("pdf.date", { date: formatDate(q.createdAt) }),
  ].filter((x): x is string => !!x);
  for (const line of wrap(facts.join(" · "), reg, 9, right - M)) {
    text(line, M, y, 9, reg, MUTED);
    y -= 12;
  }
  y -= 14;

  // The lines.
  page.drawRectangle({ x: M, y: y - 6, width: right - M, height: 22, color: MINT });
  text(t("pdf.item"), M + 8, y, 9, bold, BRAND);
  textRight(t("pdf.amount"), right - 8, y, 9, bold, BRAND);
  y -= 26;
  const { lines, total } = costSheetLines(q.breakdown, (k, v) => t(k, v));
  for (const l of lines) {
    const font = l.strong ? bold : reg;
    const labelLines = wrap(l.label, font, 10, right - M - 150);
    labelLines.forEach((s, i) => text(s, M + 8, y - i * 12, 10, font, l.strong ? BRAND : INK));
    textRight(
      `${l.minus ? "− " : ""}${formatINRFull(l.amount)}`,
      right - 8,
      y,
      10,
      font,
      l.minus ? rgb(0.02, 0.47, 0.34) : l.strong ? BRAND : INK,
    );
    let h = labelLines.length * 12;
    if (l.note) {
      text(l.note, M + 8, y - h, 8, reg, MUTED);
      h += 10;
    }
    y -= h + 6;
    page.drawLine({ start: { x: M, y: y + 2 }, end: { x: right, y: y + 2 }, color: LINE });
    y -= 8;
  }
  y -= 4;
  page.drawRectangle({ x: M, y: y - 14, width: right - M, height: 36, color: MINT });
  text(t("lines.total"), M + 8, y, 12, bold, BRAND);
  textRight(formatINRFull(total), right - 8, y - 2, 16, bold, BRAND);
  y -= 46;

  if (q.note)
    for (const line of wrap(q.note, reg, 9.5, right - M)) {
      text(line, M, y, 9.5, reg, INK);
      y -= 13;
    }
  if (d.agentName) {
    y -= 6;
    text(t("pdf.agent", { name: d.agentName, firm: d.firm.name }), M, y, 9.5, reg, INK);
  }

  for (const [i, line] of wrap(t("disclaimer"), reg, 8, right - M).entries())
    text(line, M, 70 - i * 11, 8, reg, MUTED);
  text(t("pdf.footer", { by: d.by, at: d.at }), M, 36, 7.5, reg, MUTED);
  return doc.save();
}
