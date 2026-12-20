import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { AGEING_BUCKETS } from "@/lib/collections";
import { formatDate, formatINRFull } from "@/lib/format";
import type { PartyStatement } from "@/server/domain/collections";
import { BRAND, fonts, INK, LINE, MINT, MUTED, wrap, type PdfT } from "./invoice";

const ROSE = rgb(0.75, 0.07, 0.24);

/**
 * Statement of account for one developer, A4: the firm's brokerage invoices, what came in (with
 * TDS) and what is still owed, by age. Sent to the developer's accounts team when chasing payment.
 */
export async function renderAccountStatementPdf(
  d: PartyStatement & { by: string; at: string },
  t: PdfT,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [regBytes, boldBytes] = await fonts();
  const reg = await doc.embedFont(regBytes, { subset: true });
  const bold = await doc.embedFont(boldBytes, { subset: true });
  doc.setTitle(t("title"));
  doc.setCreator("HomedizaCRM");
  doc.setProducer("HomedizaCRM");

  const W = 595.28;
  const H = 841.89;
  const M = 44;
  const right = W - M;
  let page: PDFPage = doc.addPage([W, H]);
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

  page.drawRectangle({ x: 0, y: H - 100, width: W, height: 100, color: BRAND });
  text(d.firm.legalName || d.firm.name, M, H - 50, 17, bold, rgb(1, 1, 1));
  const addr = [d.firm.address, d.firm.city].filter(Boolean).join(", ");
  const mint = rgb(0xa7 / 255, 0xd7 / 255, 0xc2 / 255);
  if (addr) text(addr, M, H - 68, 8.5, reg, mint);
  if (d.firm.gstin) text(t("gstin", { n: d.firm.gstin }), M, H - 81, 8.5, reg, mint);
  textRight(t("title"), right, H - 50, 15, bold, rgb(1, 1, 1));
  textRight(t("asOf", { date: formatDate(d.today) }), right, H - 68, 8.5, reg, rgb(1, 1, 1));

  let y = H - 136;
  text(t("to"), M, y + 14, 8.5, reg, MUTED);
  text(d.party.name, M, y - 2, 15, bold, BRAND);
  y -= 18;
  if (d.party.gstin) {
    text(t("gstin", { n: d.party.gstin }), M, y, 9, reg, MUTED);
    y -= 12;
  }
  text(t("period", { date: formatDate(d.since) }), M, y, 9, reg, MUTED);
  y -= 22;

  // Totals.
  const boxes: [string, bigint][] = [
    [t("invoiced"), d.invoicedPaise],
    [t("received"), d.receivedPaise],
    [t("tds"), d.tdsPaise],
    [t("balance"), d.balancePaise],
  ];
  const gap = 8;
  const bw = (right - M - gap * 3) / 4;
  boxes.forEach(([label, paise], i) => {
    const x = M + i * (bw + gap);
    page.drawRectangle({ x, y: y - 40, width: bw, height: 48, color: MINT });
    text(label, x + 8, y - 6, 8.5, reg, MUTED);
    text(formatINRFull(paise), x + 8, y - 26, 12, bold, i === 3 && paise > 0n ? ROSE : BRAND);
  });
  y -= 62;

  // Ageing of the balance.
  const aw = (right - M) / AGEING_BUCKETS.length;
  AGEING_BUCKETS.forEach((b, i) => {
    const x = M + i * aw;
    text(t(`ageing.${b}`), x, y, 8, reg, MUTED);
    text(
      formatINRFull(d.buckets[b]),
      x,
      y - 13,
      10,
      bold,
      b !== "notDue" && d.buckets[b] > 0n ? ROSE : INK,
    );
  });
  y -= 36;

  // Invoices.
  const cols = {
    no: M + 6,
    date: M + 120,
    due: M + 205,
    total: M + 330,
    bal: M + 420,
    age: right - 6,
  };
  const header = () => {
    page.drawRectangle({ x: M, y: y - 6, width: right - M, height: 22, color: MINT });
    text(t("col.invoice"), cols.no, y, 9, bold, BRAND);
    text(t("col.date"), cols.date, y, 9, bold, BRAND);
    text(t("col.due"), cols.due, y, 9, bold, BRAND);
    textRight(t("col.total"), cols.total, y, 9, bold, BRAND);
    textRight(t("col.balance"), cols.bal, y, 9, bold, BRAND);
    textRight(t("col.age"), cols.age, y, 9, bold, BRAND);
    y -= 22;
  };
  const room = (h: number) => {
    if (y - h < 100) {
      page = doc.addPage([W, H]);
      y = H - 60;
      return true;
    }
    return false;
  };
  header();
  if (!d.lines.length) {
    text(t("none"), cols.no, y, 9.5, reg, MUTED);
    y -= 18;
  }
  for (const l of d.lines) {
    if (room(20)) header();
    text(l.number, cols.no, y, 9.5);
    text(l.invoiceDate ? formatDate(l.invoiceDate) : "—", cols.date, y, 9.5);
    text(l.dueDate ? formatDate(l.dueDate) : "—", cols.due, y, 9.5);
    textRight(formatINRFull(l.totalPaise), cols.total, y, 9.5);
    textRight(formatINRFull(l.balancePaise), cols.bal, y, 9.5, l.balancePaise > 0n ? bold : reg);
    textRight(
      l.balancePaise <= 0n
        ? t("settled")
        : l.daysPastDue > 0
          ? t("days", { n: l.daysPastDue })
          : t("notDue"),
      cols.age,
      y,
      9,
      reg,
      l.daysPastDue > 0 ? ROSE : MUTED,
    );
    y -= 16;
    page.drawLine({ start: { x: M, y: y + 6 }, end: { x: right, y: y + 6 }, color: LINE });
  }

  // Payments received.
  y -= 14;
  if (room(60)) y -= 0;
  text(t("paymentsTitle"), M, y, 11, bold, BRAND);
  y -= 20;
  const pc = { date: M + 6, no: M + 100, mode: M + 230, amount: M + 400, tds: right - 6 };
  const pHeader = () => {
    page.drawRectangle({ x: M, y: y - 6, width: right - M, height: 22, color: MINT });
    text(t("col.date"), pc.date, y, 9, bold, BRAND);
    text(t("col.invoice"), pc.no, y, 9, bold, BRAND);
    text(t("col.reference"), pc.mode, y, 9, bold, BRAND);
    textRight(t("col.amount"), pc.amount, y, 9, bold, BRAND);
    textRight(t("col.tds"), pc.tds, y, 9, bold, BRAND);
    y -= 22;
  };
  pHeader();
  if (!d.payments.length) {
    text(t("noPayments"), pc.date, y, 9.5, reg, MUTED);
    y -= 18;
  }
  for (const p of d.payments) {
    if (room(20)) pHeader();
    text(formatDate(p.receivedOn), pc.date, y, 9.5);
    text(p.number, pc.no, y, 9.5);
    const ref = [t(`modes.${p.mode}`), p.reference].filter(Boolean).join(" · ");
    text(wrap(ref, reg, 9, pc.amount - pc.mode - 70)[0] ?? "", pc.mode, y, 9);
    textRight(formatINRFull(p.amountPaise), pc.amount, y, 9.5);
    textRight(p.tdsPaise > 0n ? formatINRFull(p.tdsPaise) : "—", pc.tds, y, 9.5);
    y -= 16;
    page.drawLine({ start: { x: M, y: y + 6 }, end: { x: right, y: y + 6 }, color: LINE });
  }

  for (const [i, line] of wrap(t("note", { firm: d.firm.name }), reg, 8, right - M).entries())
    text(line, M, 70 - i * 11, 8, reg, MUTED);
  text(t("footer", { by: d.by, at: d.at }), M, 36, 7.5, reg, MUTED);
  return doc.save();
}
