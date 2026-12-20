import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatDate, formatINRFull } from "@/lib/format";
import type { BuyerPortalView } from "@/server/domain/buyer-portal";
import { BRAND, fonts, INK, LINE, MINT, MUTED, wrap, type PdfT } from "./invoice";

export type StatementPdfData = {
  view: BuyerPortalView;
  firm: { name: string; legalName: string | null; address: string | null; city: string | null };
  today: string;
  /** Who downloaded it and when (IST), printed in the footer. */
  by: string;
  at: string;
};

type State = "paid" | "part" | "due" | "overdue";
function stateOf(p: BuyerPortalView["payments"][number], today: string): State {
  const amount = BigInt(p.amountPaise);
  const got = BigInt(p.receivedPaise);
  if (got >= amount) return "paid";
  if (p.dueOn && p.dueOn < today) return "overdue";
  return got > 0n ? "part" : "due";
}

/**
 * A buyer's payment statement, A4: the flat, totals and every instalment with what was paid. It is
 * the firm's record for the buyer and their bank, not a demand letter; the footer says so.
 */
export async function renderStatementPdf(d: StatementPdfData, t: PdfT): Promise<Uint8Array> {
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
  if (addr) text(addr, M, H - 68, 8.5, reg, rgb(0xa7 / 255, 0xd7 / 255, 0xc2 / 255));
  textRight(t("title"), right, H - 50, 15, bold, rgb(1, 1, 1));
  textRight(t("asOf", { date: formatDate(d.today) }), right, H - 68, 8.5, reg, rgb(1, 1, 1));

  const v = d.view;
  const u = v.unit;
  let y = H - 136;
  text(v.buyerName, M, y, 15, bold, BRAND);
  y -= 18;
  const flat = [u.projectName, [u.towerName, u.unitNumber].filter(Boolean).join(" · ")]
    .filter(Boolean)
    .join(" · ");
  if (flat) {
    text(flat, M, y, 10.5, reg, INK);
    y -= 14;
  }
  const facts = [
    u.reraNumber ? t("rera", { n: u.reraNumber }) : null,
    t("bookedOn", { date: formatDate(v.bookedOn) }),
    t("value", { amount: formatINRFull(BigInt(v.agreementValuePaise)) }),
  ].filter((x): x is string => !!x);
  for (const line of wrap(facts.join(" · "), reg, 9, right - M)) {
    text(line, M, y, 9, reg, MUTED);
    y -= 12;
  }
  y -= 10;

  // Totals.
  const boxes: [string, string][] = [
    [t("total"), v.totals.duePaise],
    [t("paid"), v.totals.receivedPaise],
    [t("pending"), v.totals.pendingPaise],
    [t("overdue"), v.totals.overduePaise],
  ];
  const gap = 8;
  const bw = (right - M - gap * 3) / 4;
  boxes.forEach(([label, paise], i) => {
    const x = M + i * (bw + gap);
    page.drawRectangle({ x, y: y - 40, width: bw, height: 48, color: MINT });
    text(label, x + 8, y - 6, 8.5, reg, MUTED);
    const red = i === 3 && paise !== "0";
    text(
      formatINRFull(BigInt(paise)),
      x + 8,
      y - 26,
      12,
      bold,
      red ? rgb(0.75, 0.07, 0.24) : BRAND,
    );
  });
  y -= 66;

  // Instalments.
  const cols = { label: M + 6, due: M + 220, amount: M + 340, paid: M + 420, status: right - 6 };
  const header = () => {
    page.drawRectangle({ x: M, y: y - 6, width: right - M, height: 22, color: MINT });
    text(t("col.instalment"), cols.label, y, 9, bold, BRAND);
    text(t("col.due"), cols.due, y, 9, bold, BRAND);
    textRight(t("col.amount"), cols.amount, y, 9, bold, BRAND);
    textRight(t("col.paid"), cols.paid, y, 9, bold, BRAND);
    textRight(t("col.status"), cols.status, y, 9, bold, BRAND);
    y -= 24;
  };
  header();
  if (!v.payments.length) {
    text(t("none"), cols.label, y, 9.5, reg, MUTED);
    y -= 18;
  }
  for (const p of v.payments) {
    const lines = wrap(p.label, reg, 9.5, cols.due - cols.label - 10);
    const h = Math.max(1, lines.length) * 12 + (p.receivedOn ? 11 : 0) + 8;
    if (y - h < 110) {
      page = doc.addPage([W, H]);
      y = H - 60;
      header();
    }
    lines.forEach((l, i) => text(l, cols.label, y - i * 12, 9.5));
    text(p.dueOn ? formatDate(p.dueOn) : t("noDate"), cols.due, y, 9.5);
    textRight(formatINRFull(BigInt(p.amountPaise)), cols.amount, y, 9.5);
    textRight(formatINRFull(BigInt(p.receivedPaise)), cols.paid, y, 9.5);
    const s = stateOf(p, d.today);
    textRight(
      t(`status.${s}`),
      cols.status,
      y,
      9,
      bold,
      s === "overdue" ? rgb(0.75, 0.07, 0.24) : s === "paid" ? BRAND : INK,
    );
    if (p.receivedOn)
      textRight(
        t("paidOn", { date: formatDate(p.receivedOn) }),
        cols.paid,
        y - 11,
        7.5,
        reg,
        MUTED,
      );
    y -= h;
    page.drawLine({ start: { x: M, y: y + 4 }, end: { x: right, y: y + 4 }, color: LINE });
    y -= 4;
  }

  for (const [i, line] of wrap(t("disclaimer", { firm: d.firm.name }), reg, 8, right - M).entries())
    text(line, M, 70 - i * 11, 8, reg, MUTED);
  text(t("footer", { by: d.by, at: d.at }), M, 36, 7.5, reg, MUTED);
  return doc.save();
}
