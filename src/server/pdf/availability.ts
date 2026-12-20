import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { formatINR } from "@/lib/format";
import { UNIT_STATUSES, type UnitStatus } from "@/lib/inventory-options";
import { BRAND, fonts, INK, LINE, MUTED, type PdfT } from "./invoice";

export type AvailabilityPdfData = {
  firm: string;
  tower: {
    name: string;
    totalFloors: number;
    projectName: string;
    locality: string | null;
    city: string | null;
    rera: string | null;
  };
  units: {
    unitNumber: string;
    floor: number | null;
    bhk: number | null;
    status: UnitStatus;
    pricePaise: bigint | null;
  }[];
  /** Who downloaded it and when (IST), printed in the footer of every page. */
  by: string;
  at: string;
};

const hex = (h: string) =>
  rgb(
    parseInt(h.slice(1, 3), 16) / 255,
    parseInt(h.slice(3, 5), 16) / 255,
    parseInt(h.slice(5, 7), 16) / 255,
  );

/** The status chip tones (emerald, amber, violet, rose, neutral), as print-safe fills and inks. */
const TONE: Record<UnitStatus, { fill: RGB; ink: RGB; edge: RGB }> = {
  available: { fill: hex("#D1FAE5"), ink: hex("#065F46"), edge: hex("#A7F3D0") },
  hold: { fill: hex("#FEF3C7"), ink: hex("#92400E"), edge: hex("#FDE68A") },
  blocked: { fill: hex("#F3F4F6"), ink: hex("#4B5563"), edge: hex("#E5E7EB") },
  booked: { fill: hex("#EDE9FE"), ink: hex("#5B21B6"), edge: hex("#DDD6FE") },
  sold: { fill: hex("#FFE4E6"), ink: hex("#9F1239"), edge: hex("#FECDD3") },
  rented: { fill: hex("#EDE9FE"), ink: hex("#5B21B6"), edge: hex("#DDD6FE") },
};

const fit = (s: string, font: PDFFont, size: number, width: number) => {
  if (font.widthOfTextAtSize(s, size) <= width) return s;
  let out = s;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}…`, size) > width) out = out.slice(0, -1);
  return `${out}…`;
};

/**
 * A tower's availability chart: one row per floor, top floor first, each flat coloured by status
 * with its number, BHK and price, so a broker can print it or send it to a client. A4 portrait;
 * tall towers continue on more pages. Prices and status are as of the time printed in the footer.
 */
export async function renderAvailabilityPdf(d: AvailabilityPdfData, t: PdfT): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [regBytes, boldBytes] = await fonts();
  const reg = await doc.embedFont(regBytes, { subset: true });
  const bold = await doc.embedFont(boldBytes, { subset: true });
  doc.setTitle(t("title", { tower: d.tower.name, project: d.tower.projectName }));
  doc.setCreator("HomedizaCRM");
  doc.setProducer("HomedizaCRM");

  const byFloor = new Map<number, AvailabilityPdfData["units"]>();
  for (const u of d.units) {
    const f = u.floor ?? 0;
    byFloor.set(f, [...(byFloor.get(f) ?? []), u]);
  }
  for (const list of byFloor.values())
    list.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, "en", { numeric: true }));
  const top = Math.max(d.tower.totalFloors, ...byFloor.keys());
  const bottom = Math.min(1, ...byFloor.keys());
  const floors: number[] = [];
  for (let f = top; f >= bottom; f--) floors.push(f);
  const perFloor = Math.max(1, ...[...byFloor.values()].map((l) => l.length));
  const counts = new Map<UnitStatus, number>();
  for (const u of d.units) counts.set(u.status, (counts.get(u.status) ?? 0) + 1);

  const W = 595.28;
  const H = 841.89;
  const M = 36;
  const right = W - M;
  const labelW = 54;
  const gap = 4;
  const cellW = Math.min(110, (right - M - labelW - gap * (perFloor - 1)) / perFloor);
  const rowH = 34;
  const gridTop = H - 178;
  const gridBottom = 64;
  const rowsPerPage = Math.max(1, Math.floor((gridTop - gridBottom) / rowH));
  const pages = Math.max(1, Math.ceil(floors.length / rowsPerPage));

  for (let p = 0; p < pages; p++) {
    const page: PDFPage = doc.addPage([W, H]);
    const text = (s: string, x: number, y: number, size = 9, font = reg, color = INK) =>
      page.drawText(s, { x, y, size, font, color });

    page.drawRectangle({ x: 0, y: H - 92, width: W, height: 92, color: BRAND });
    text(d.firm, M, H - 44, 15, bold, rgb(1, 1, 1));
    const title = t("heading");
    text(title, right - bold.widthOfTextAtSize(title, 13), H - 44, 13, bold, rgb(1, 1, 1));
    const place = [d.tower.locality, d.tower.city].filter(Boolean).join(", ");
    text(fit(place, reg, 8.5, right - M), M, H - 62, 8.5, reg, hex("#A7D7C2"));

    let y = H - 122;
    text(
      t("towerOf", { tower: d.tower.name, project: d.tower.projectName }),
      M,
      y,
      14,
      bold,
      BRAND,
    );
    if (d.tower.rera) {
      const r = t("rera", { n: d.tower.rera });
      text(
        fit(r, reg, 8.5, 220),
        right - Math.min(220, reg.widthOfTextAtSize(r, 8.5)),
        y + 2,
        8.5,
        reg,
        MUTED,
      );
    }
    y -= 26;
    // Legend with counts.
    let x = M;
    for (const s of UNIT_STATUSES) {
      const n = counts.get(s) ?? 0;
      const label = t("legend", { status: t(`status.${s}`), n });
      page.drawRectangle({
        x,
        y: y - 2,
        width: 10,
        height: 10,
        color: TONE[s].fill,
        borderColor: TONE[s].edge,
        borderWidth: 1,
      });
      text(label, x + 14, y, 8.5, reg, INK);
      x += 14 + reg.widthOfTextAtSize(label, 8.5) + 14;
    }

    const slice = floors.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    let ry = gridTop;
    for (const f of slice) {
      const cellY = ry - rowH + gap;
      text(
        f === 0 ? t("ground") : t("floor", { n: f }),
        M,
        cellY + (rowH - gap) / 2 - 3,
        8.5,
        reg,
        MUTED,
      );
      const list = byFloor.get(f) ?? [];
      if (!list.length) text(t("empty"), M + labelW, cellY + (rowH - gap) / 2 - 3, 8, reg, MUTED);
      list.forEach((u, i) => {
        const cx = M + labelW + i * (cellW + gap);
        const tone = TONE[u.status];
        page.drawRectangle({
          x: cx,
          y: cellY,
          width: cellW,
          height: rowH - gap,
          color: tone.fill,
          borderColor: tone.edge,
          borderWidth: 0.8,
        });
        text(
          fit(u.unitNumber, bold, 8.5, cellW - 8),
          cx + 4,
          cellY + rowH - gap - 11,
          8.5,
          bold,
          tone.ink,
        );
        const meta = [
          u.bhk ? t("bhk", { n: u.bhk }) : null,
          u.pricePaise !== null ? formatINR(u.pricePaise) : null,
        ]
          .filter(Boolean)
          .join(" · ");
        text(fit(meta, reg, 7, cellW - 8), cx + 4, cellY + 5, 7, reg, tone.ink);
      });
      page.drawLine({
        start: { x: M, y: ry - rowH + gap / 2 },
        end: { x: right, y: ry - rowH + gap / 2 },
        color: LINE,
        thickness: 0.5,
      });
      ry -= rowH;
    }

    text(t("note"), M, 46, 7.5, reg, MUTED);
    text(t("footer", { by: d.by, at: d.at }), M, 32, 7.5, reg, MUTED);
    if (pages > 1) {
      const pg = t("page", { n: p + 1, of: pages });
      text(pg, right - reg.widthOfTextAtSize(pg, 7.5), 32, 7.5, reg, MUTED);
    }
  }
  return doc.save();
}
