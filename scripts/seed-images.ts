/**
 * Fictional listing photos for the seed: a simple drawn building as a PNG, made here so the seed
 * needs no image files. Each variant changes the colours a little.
 */
import { crc32, deflateSync } from "node:zlib";

type RGB = [number, number, number];

function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

export function buildingPng(variant: number, w = 480, h = 360): Uint8Array {
  const sky: RGB = [221 - variant * 6, 238, 246 - variant * 4];
  const wall: RGB = [
    [246, 248, 245],
    [239, 230, 214],
    [224, 232, 228],
    [242, 236, 228],
  ][variant % 4] as RGB;
  const green: RGB = [31, 122, 99];
  const dark: RGB = [11, 61, 53];
  const glass: RGB = [167, 215, 194];
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const bx0 = Math.round(w * (0.28 + (variant % 3) * 0.04));
  const bx1 = Math.round(w * 0.72);
  const top = Math.round(h * (0.18 + (variant % 2) * 0.06));
  const ground = Math.round(h * 0.8);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      let c: RGB;
      if (y >= ground) c = y < ground + 6 ? dark : green;
      else if (x >= bx0 && x < bx1 && y >= top) {
        const cx = (x - bx0) % 36;
        const cy = (y - top) % 30;
        c = cx > 8 && cx < 28 && cy > 8 && cy < 22 ? glass : wall;
        if (x - bx0 < 3 || bx1 - x <= 3 || y - top < 3) c = dark;
      } else {
        const t = y / ground;
        c = [sky[0] - t * 30, sky[1] - t * 20, sky[2] - t * 10].map(Math.round) as RGB;
      }
      raw.set(c, row + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
