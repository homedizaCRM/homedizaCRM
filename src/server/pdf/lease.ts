import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import { formatDate, formatINRFull, formatRent } from "@/lib/format";
import { BRAND, fonts, INK, LINE, MINT, MUTED, wrap, type PdfT } from "./invoice";

export type LeasePdfData = {
  lease: {
    status: string;
    startOn: string;
    endOn: string;
    endedOn: string | null;
    months: number;
    lockInMonths: number;
    noticeMonths: number;
    rentPaise: bigint;
    depositPaise: bigint;
    escalationBps: number;
    rentDueDay: number;
    brokerageOwnerPaise: bigint;
    brokerageTenantPaise: bigint;
    home: string;
    bhk: number | null;
    ownerName: string;
    /** Null when the tenant's lead is outside the user's lead scope. */
    tenantName: string | null;
  };
  firm: { name: string; legalName: string | null; address: string | null; city: string | null };
  /** Who downloaded it and when (IST), printed in the footer. */
  by: string;
  at: string;
};

/**
 * A one-page lease summary, A4, for the file or to share with the owner and tenant. It is a summary
 * of what the firm recorded, not the leave and licence agreement itself; the footer says so.
 */
export async function renderLeasePdf(d: LeasePdfData, t: PdfT): Promise<Uint8Array> {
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
  const l = d.lease;
  text(l.home, M, y, 15, bold, BRAND);
  y -= 18;
  if (l.bhk) {
    text(t("bhk", { n: l.bhk }), M, y, 10, reg, MUTED);
    y -= 14;
  }
  y -= 10;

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

  section(t("parties"), [
    [t("owner"), l.ownerName],
    [t("tenant"), l.tenantName ?? t("tenantHidden")],
  ]);
  section(t("term"), [
    [t("starts"), formatDate(l.startOn)],
    [t("ends"), formatDate(l.endOn)],
    ...(l.endedOn && l.status !== "active"
      ? [[t("endedOn"), formatDate(l.endedOn)] as [string, string]]
      : []),
    [t("months"), t("monthsValue", { n: l.months })],
    [t("lockIn"), l.lockInMonths ? t("monthsValue", { n: l.lockInMonths }) : t("none")],
    [t("notice"), l.noticeMonths ? t("monthsValue", { n: l.noticeMonths }) : t("none")],
    [t("status"), t(`statuses.${l.status}`)],
  ]);
  section(t("money"), [
    [t("rent"), formatRent(l.rentPaise)],
    [t("rentDay"), t("rentDayValue", { n: l.rentDueDay })],
    [t("deposit"), formatINRFull(l.depositPaise)],
    [t("increase"), l.escalationBps ? `${l.escalationBps / 100}%` : t("none")],
  ]);
  section(t("brokerage"), [
    [t("fromOwner"), formatINRFull(l.brokerageOwnerPaise)],
    [t("fromTenant"), formatINRFull(l.brokerageTenantPaise)],
  ]);

  for (const [i, line] of wrap(t("disclaimer"), reg, 8, right - M).entries())
    text(line, M, 70 - i * 11, 8, reg, MUTED);
  text(t("footer", { by: d.by, at: d.at }), M, 36, 7.5, reg, MUTED);
  return doc.save();
}
