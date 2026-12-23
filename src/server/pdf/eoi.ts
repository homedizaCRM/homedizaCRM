import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import { formatDate, formatINRFull } from "@/lib/format";
import { BRAND, fonts, INK, LINE, MINT, MUTED, wrap, type PdfT } from "./invoice";

export type EoiPdfData = {
  eoi: {
    label: string;
    projectName: string;
    buyerName: string;
    tokenPaise: bigint;
    paidOn: string;
    mode: string;
    reference: string | null;
    wishes: string;
    status: string;
  };
  launchOn: string | null;
  firm: { name: string; legalName: string | null; address: string | null; city: string | null };
  by: string;
  at: string;
};

/**
 * M43: a one-page EOI acknowledgement for the buyer: the queue number, the token received and the
 * buyer's wishes. It is not a booking or an allotment; the footer says so.
 */
export async function renderEoiPdf(d: EoiPdfData, t: PdfT): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [regBytes, boldBytes] = await fonts();
  const reg = await doc.embedFont(regBytes, { subset: true });
  const bold = await doc.embedFont(boldBytes, { subset: true });
  doc.setTitle(t("title"));
  doc.setCreator("HomedizaCRM");
  doc.setProducer("HomedizaCRM");

  const page: PDFPage = doc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const M = 44;
  const right = width - M;
  const text = (s: string, x: number, y: number, size = 10, font = reg, color = INK) =>
    page.drawText(s, { x, y, size, font, color });

  page.drawRectangle({ x: 0, y: height - 100, width, height: 100, color: BRAND });
  text(d.firm.legalName || d.firm.name, M, height - 50, 17, bold, rgb(1, 1, 1));
  const addr = [d.firm.address, d.firm.city].filter(Boolean).join(", ");
  if (addr) text(addr, M, height - 68, 8.5, reg, rgb(0xa7 / 255, 0xd7 / 255, 0xc2 / 255));
  const title = t("title");
  text(title, right - bold.widthOfTextAtSize(title, 15), height - 50, 15, bold, rgb(1, 1, 1));

  let y = height - 150;
  text(d.eoi.projectName, M, y, 15, bold, BRAND);
  // The queue number, large, on the right.
  const q = d.eoi.label;
  text(t("queue"), right - reg.widthOfTextAtSize(t("queue"), 9), y + 22, 9, reg, MUTED);
  text(q, right - bold.widthOfTextAtSize(q, 28), y - 8, 28, bold, BRAND);
  y -= 18;
  text(d.eoi.buyerName, M, y, 11, reg, INK);
  y -= 34;

  const section = (heading: string, rows: [string, string][]) => {
    page.drawRectangle({ x: M, y: y - 6, width: right - M, height: 22, color: MINT });
    text(heading, M + 8, y, 10, bold, BRAND);
    y -= 26;
    for (const [k, v] of rows) {
      text(k, M + 8, y, 9.5, reg, MUTED);
      const lines = wrap(v, reg, 10, right - M - 200);
      lines.forEach((line, i) => text(line, M + 200, y - i * 13, 10));
      y -= 13 * lines.length + 6;
      page.drawLine({ start: { x: M, y: y + 3 }, end: { x: right, y: y + 3 }, color: LINE });
      y -= 6;
    }
    y -= 10;
  };

  section(t("token"), [
    [t("amount"), formatINRFull(d.eoi.tokenPaise)],
    [t("paidOn"), formatDate(d.eoi.paidOn)],
    [t("mode"), d.eoi.reference ? `${d.eoi.mode} · ${d.eoi.reference}` : d.eoi.mode],
  ]);
  section(t("wishesTitle"), [
    [t("wishes"), d.eoi.wishes],
    [t("launch"), d.launchOn ? formatDate(d.launchOn) : t("launchTbc")],
    [t("status"), d.eoi.status],
  ]);

  for (const [i, line] of wrap(t("disclaimer"), reg, 8.5, right - M).entries())
    text(line, M, y - i * 12, 8.5, reg, MUTED);
  text(t("footer", { by: d.by, at: d.at }), M, 36, 7.5, reg, MUTED);
  return doc.save();
}
