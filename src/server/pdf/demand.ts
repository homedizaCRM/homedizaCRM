import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import { formatDate, formatINRFull } from "@/lib/format";
import { BRAND, fonts, INK, LINE, MINT, MUTED, wrap, type PdfT } from "./invoice";

export type DemandPdfData = {
  buyerName: string;
  projectName: string;
  reraNumber: string | null;
  unit: string;
  agreementValuePaise: bigint;
  stageName: string;
  completedOn: string;
  label: string;
  amountPaise: bigint;
  alreadyPaidPaise: bigint;
  dueOn: string;
  receivedTotalPaise: bigint;
  earlierOverduePaise: bigint;
  firm: { name: string; legalName: string | null; address: string | null; city: string | null };
  issuedOn: string;
  by: string;
  at: string;
};

/**
 * M45: a one-page demand letter: a construction stage is done, so this installment is now due by
 * a date. Amounts as agreed in the payment schedule; tax lines are the developer's to add.
 */
export async function renderDemandPdf(d: DemandPdfData, t: PdfT): Promise<Uint8Array> {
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

  let y = height - 140;
  const dated = t("dated", { date: formatDate(d.issuedOn) });
  text(dated, right - reg.widthOfTextAtSize(dated, 9.5), y, 9.5, reg, MUTED);
  text(t("to"), M, y, 9.5, reg, MUTED);
  y -= 16;
  text(d.buyerName, M, y, 12, bold, INK);
  y -= 15;
  text(d.unit, M, y, 10, reg, INK);
  y -= 30;

  for (const [i, line] of wrap(
    t("body", { stage: d.stageName, project: d.projectName, date: formatDate(d.completedOn) }),
    reg,
    10.5,
    right - M,
  ).entries())
    text(line, M, y - i * 15, 10.5);
  y -= 15 * 3 + 16;

  // The amount due, large.
  const left = d.amountPaise - d.alreadyPaidPaise;
  page.drawRectangle({ x: M, y: y - 46, width: right - M, height: 62, color: MINT });
  text(t("payBy", { date: formatDate(d.dueOn) }), M + 14, y - 4, 10, bold, BRAND);
  const amt = formatINRFull(left > 0n ? left : 0n);
  text(amt, right - 14 - bold.widthOfTextAtSize(amt, 22), y - 30, 22, bold, BRAND);
  text(d.label, M + 14, y - 30, 10.5, reg, INK);
  y -= 80;

  const rows: [string, string][] = [
    [t("project"), d.reraNumber ? `${d.projectName} · RERA ${d.reraNumber}` : d.projectName],
    [t("stage"), `${d.stageName} · ${formatDate(d.completedOn)}`],
    [t("installment"), formatINRFull(d.amountPaise)],
  ];
  if (d.alreadyPaidPaise > 0n) rows.push([t("alreadyPaid"), formatINRFull(d.alreadyPaidPaise)]);
  rows.push([t("agreement"), formatINRFull(d.agreementValuePaise)]);
  rows.push([t("receivedSoFar"), formatINRFull(d.receivedTotalPaise)]);
  if (d.earlierOverduePaise > 0n)
    rows.push([t("earlierOverdue"), formatINRFull(d.earlierOverduePaise)]);
  for (const [k, v] of rows) {
    text(k, M + 8, y, 9.5, reg, MUTED);
    text(v, M + 200, y, 10);
    y -= 19;
    page.drawLine({ start: { x: M, y: y + 6 }, end: { x: right, y: y + 6 }, color: LINE });
  }
  y -= 18;
  for (const [i, line] of wrap(t("note"), reg, 9, right - M).entries())
    text(line, M, y - i * 13, 9, reg, MUTED);
  text(t("footer", { by: d.by, at: d.at }), M, 36, 7.5, reg, MUTED);
  return doc.save();
}
