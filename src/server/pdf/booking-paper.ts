import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  EMPTY_VALUE,
  paragraphs,
  renderPaperBody,
  type PaperKind,
  type PaperSnapshot,
  type PaperStatus,
} from "@/lib/booking-papers";
import { formatDate, formatDateTime, formatINRFull } from "@/lib/format";
import { BRAND, fonts, INK, LINE, MINT, MUTED, wrap, type PdfT } from "./invoice";

export type PaperPdfData = {
  paper: {
    kind: PaperKind;
    number: string;
    status: PaperStatus;
    snapshot: PaperSnapshot;
    contentHash: string | null;
    acceptedAt: Date | null;
    acceptedVia: "sms" | "email" | null;
    declinedAt: Date | null;
    withdrawnAt: Date | null;
  };
  firm: { name: string; legalName: string | null; address: string | null; city: string | null };
  /** Who downloaded it and when (IST), printed in the footer. */
  by: string;
  at: string;
};

/**
 * A booking form or allotment letter, A4: the particulars, the payment schedule, the firm's
 * wording filled from the booking, and the buyer's acceptance (or where it stands). Drafts and
 * withdrawn papers carry a large mark so they are never mistaken for an accepted one.
 */
export async function renderPaperPdf(d: PaperPdfData, t: PdfT): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [regBytes, boldBytes] = await fonts();
  const reg = await doc.embedFont(regBytes, { subset: true });
  const bold = await doc.embedFont(boldBytes, { subset: true });
  const p = d.paper;
  const title = t(`kinds.${p.kind}`);
  doc.setTitle(`${title} ${p.number}`);
  doc.setCreator("HomedizaCRM");
  doc.setProducer("HomedizaCRM");

  const W = 595.28;
  const H = 841.89;
  const M = 48;
  const right = W - M;
  const BOTTOM = 80;
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const text = (s: string, x: number, yy: number, size = 10, font: PDFFont = reg, color = INK) =>
    page.drawText(s, { x, y: yy, size, font, color });
  const textRight = (
    s: string,
    x: number,
    yy: number,
    size = 10,
    font: PDFFont = reg,
    color = INK,
  ) => text(s, x - font.widthOfTextAtSize(s, size), yy, size, font, color);

  const mark =
    p.status === "draft"
      ? t("pdf.markDraft")
      : p.status === "withdrawn"
        ? t("pdf.markWithdrawn")
        : null;
  const newPage = () => {
    page = doc.addPage([W, H]);
    pages.push(page);
    if (mark)
      page.drawText(mark, {
        x: 120,
        y: 260,
        size: 92,
        font: bold,
        color: rgb(0xdd / 255, 0xee / 255, 0xe6 / 255),
        rotate: degrees(40),
      });
    if (pages.length === 1) {
      page.drawRectangle({ x: 0, y: H - 104, width: W, height: 104, color: BRAND });
      text(d.firm.legalName || d.firm.name, M, H - 52, 17, bold, rgb(1, 1, 1));
      const addr = [d.firm.address, d.firm.city].filter(Boolean).join(", ");
      if (addr) text(addr, M, H - 70, 8.5, reg, rgb(0xa7 / 255, 0xd7 / 255, 0xc2 / 255));
      textRight(title, right, H - 52, 15, bold, rgb(1, 1, 1));
      textRight(p.number, right, H - 70, 8.5, reg, rgb(1, 1, 1));
      y = H - 140;
    } else {
      text(`${title} · ${p.number}`, M, H - 44, 8.5, reg, MUTED);
      y = H - 72;
    }
  };
  const ensure = (h: number) => {
    if (y - h < BOTTOM) newPage();
  };
  newPage();

  const v = p.snapshot.values;
  text(t("pdf.date", { date: v["paper.date"] }), M, y, 9.5, reg, MUTED);
  y -= 26;

  // Particulars.
  const flat = [v["unit.tower"], v["unit.number"] ? t("pdf.flatNo", { n: v["unit.number"] }) : ""]
    .filter(Boolean)
    .join(" · ");
  const home = [
    v["unit.bhk"],
    v["unit.carpet"] ? t("pdf.carpet", { area: v["unit.carpet"] }) : "",
    v["unit.super"] ? t("pdf.super", { area: v["unit.super"] }) : "",
    v["unit.floor"] ? t("pdf.floor", { n: v["unit.floor"] }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const rows: [string, string][] = (
    [
      [t("pdf.buyer"), v["buyer.name"]],
      [
        t("pdf.project"),
        [v["project.name"], v["project.rera"] ? t("pdf.rera", { n: v["project.rera"] }) : ""]
          .filter(Boolean)
          .join(" · "),
      ],
      [t("pdf.developer"), v["developer.name"]],
      [t("pdf.flat"), flat],
      [t("pdf.home"), home],
      [t("pdf.bookedOn"), v["booking.date"]],
      [t("pdf.value"), `${v["booking.value"]}\n${v["booking.value_words"]}`],
      [t("pdf.agreementOn"), v["booking.agreement_date"]],
      [t("pdf.possessionOn"), v["booking.possession_date"]],
      [t("pdf.agent"), v["agent.name"]],
    ] as [string, string][]
  ).filter(([, x]) => x && x.trim());
  page.drawRectangle({ x: M, y: y - 6, width: right - M, height: 22, color: MINT });
  text(t("pdf.particulars"), M + 8, y, 9, bold, BRAND);
  y -= 26;
  const labelW = 130;
  for (const [k, val] of rows) {
    const lines = val.split("\n").flatMap((l) => wrap(l, reg, 10, right - M - labelW - 16));
    ensure(lines.length * 13 + 10);
    text(k, M + 8, y, 9.5, reg, MUTED);
    lines.forEach((l, i) =>
      text(l, M + labelW, y - i * 13, i ? 8.5 : 10, i ? reg : bold, i ? MUTED : INK),
    );
    y -= lines.length * 13 + 4;
    page.drawLine({ start: { x: M, y: y + 2 }, end: { x: right, y: y + 2 }, color: LINE });
    y -= 8;
  }
  y -= 10;

  // Payment schedule.
  if (p.snapshot.payments.length) {
    ensure(70);
    page.drawRectangle({ x: M, y: y - 6, width: right - M, height: 22, color: MINT });
    text(t("pdf.schedule"), M + 8, y, 9, bold, BRAND);
    textRight(t("pdf.due"), right - 140, y, 9, bold, BRAND);
    textRight(t("pdf.amount"), right - 8, y, 9, bold, BRAND);
    y -= 24;
    let total = 0n;
    for (const pay of p.snapshot.payments) {
      const lines = wrap(pay.label, reg, 10, right - M - 240);
      ensure(lines.length * 12 + 10);
      lines.forEach((l, i) => text(l, M + 8, y - i * 12, 10));
      textRight(pay.dueOn ? formatDate(pay.dueOn) : EMPTY_VALUE, right - 140, y, 10, reg, MUTED);
      textRight(formatINRFull(BigInt(pay.amountPaise)), right - 8, y, 10);
      total += BigInt(pay.amountPaise);
      y -= lines.length * 12 + 4;
      page.drawLine({ start: { x: M, y: y + 2 }, end: { x: right, y: y + 2 }, color: LINE });
      y -= 8;
    }
    ensure(24);
    text(t("pdf.total"), M + 8, y, 10, bold, BRAND);
    textRight(formatINRFull(total), right - 8, y, 10, bold, BRAND);
    y -= 28;
  }

  // The wording.
  for (const para of paragraphs(renderPaperBody(p.snapshot.body, v))) {
    const lines = wrap(para, reg, 10.5, right - M);
    for (const l of lines) {
      ensure(15);
      text(l, M, y, 10.5);
      y -= 15;
    }
    y -= 8;
  }
  y -= 6;

  // Where it stands.
  const status =
    p.status === "accepted" && p.acceptedAt
      ? t("pdf.accepted", {
          name: v["buyer.name"],
          at: formatDateTime(p.acceptedAt),
          via: t(`pdf.via.${p.acceptedVia ?? "sms"}`),
        })
      : p.status === "declined" && p.declinedAt
        ? t("pdf.declined", { date: formatDate(p.declinedAt) })
        : p.status === "withdrawn" && p.withdrawnAt
          ? t("pdf.withdrawn", { date: formatDate(p.withdrawnAt) })
          : p.status === "sent"
            ? t("pdf.waiting")
            : t("pdf.draft");
  const sLines = wrap(status, bold, 10, right - M - 20);
  const hash = p.contentHash ? t("pdf.fingerprint", { hash: p.contentHash }) : null;
  const hLines = hash ? wrap(hash, reg, 7.5, right - M - 20) : [];
  const boxH = sLines.length * 14 + hLines.length * 10 + 22;
  ensure(boxH + 10);
  page.drawRectangle({
    x: M,
    y: y - boxH + 14,
    width: right - M,
    height: boxH,
    color: MINT,
    borderColor: rgb(0xc3 / 255, 0xe3 / 255, 0xd4 / 255),
    borderWidth: 1,
  });
  sLines.forEach((l, i) => text(l, M + 10, y - i * 14, 10, bold, BRAND));
  hLines.forEach((l, i) => text(l, M + 10, y - sLines.length * 14 - i * 10, 7.5, reg, MUTED));

  pages.forEach((pg, i) => {
    page = pg;
    for (const [j, line] of wrap(t("pdf.note"), reg, 7.5, right - M).entries())
      text(line, M, 56 - j * 10, 7.5, reg, MUTED);
    text(t("pdf.footer", { by: d.by, at: d.at }), M, 30, 7.5, reg, MUTED);
    textRight(t("pdf.page", { n: i + 1, of: pages.length }), right, 30, 7.5, reg, MUTED);
  });
  return doc.save();
}
