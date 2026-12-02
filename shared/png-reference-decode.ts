/**
 * IMP-1B TEST ORACLE ONLY (never product code): a small, independent PNG decoder to 8-bit RGBA
 * (non-interlaced, bit depth ≤ 8, all colour types), written from the PNG specification with
 * node:zlib. Used to check optimiser pixel equality WITHOUT trusting the codec under test.
 * Refuses anything else. Not imported by the launcher, the child or the UI bundle.
 */
import { inflateSync } from "node:zlib";

export interface Rgba { width: number; height: number; data: Uint8Array }

export function decodePngReference(b: Uint8Array): Rgba {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (!buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error("not png");
  let i = 8;
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i);
    const tag = buf.toString("latin1", i + 4, i + 8);
    const data = buf.subarray(i + 8, i + 8 + len);
    if (tag === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]!; type = data[9]!; interlace = data[12]!; }
    else if (tag === "PLTE") palette = data;
    else if (tag === "tRNS") trns = data;
    else if (tag === "IDAT") idat.push(data);
    else if (tag === "IEND") break;
    i += 12 + len;
  }
  if (interlace !== 0 || depth > 8 || width * height > 16_777_216) throw new Error("unsupported png for reference decoder");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type as 0 | 2 | 3 | 4 | 6];
  if (channels === undefined) throw new Error("bad colour type");
  const bpp = Math.max(1, (channels * depth) >> 3);
  const stride = Math.ceil((width * channels * depth) / 8);
  const raw = inflateSync(Buffer.concat(idat));
  if (raw.length !== (stride + 1) * height) throw new Error("bad image data length");
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp]! : 0, up = prev[x]!, c = x >= bpp ? prev[x - bpp]! : 0;
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? up : c) : -1;
      if (pred < 0) throw new Error("bad filter");
      line[x] = (line[x]! + pred) & 255;
    }
    const sample = (n: number): number => {
      if (depth === 8) return line[n]!;
      const bit = n * depth;
      const v = (line[bit >> 3]! >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
      return type === 3 ? v : Math.round((v * 255) / ((1 << depth) - 1));
    };
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (type === 6) { for (let k = 0; k < 4; k++) out[o + k] = line[x * 4 + k]!; }
      else if (type === 2) {
        for (let k = 0; k < 3; k++) out[o + k] = line[x * 3 + k]!;
        out[o + 3] = trns && trns.length === 6 && trns.readUInt16BE(0) === out[o] && trns.readUInt16BE(2) === out[o + 1] && trns.readUInt16BE(4) === out[o + 2] ? 0 : 255;
      } else if (type === 4) { out[o] = out[o + 1] = out[o + 2] = line[x * 2]!; out[o + 3] = line[x * 2 + 1]!; }
      else if (type === 0) {
        const g = sample(x);
        out[o] = out[o + 1] = out[o + 2] = g;
        const raw16 = depth === 8 ? g : (line[(x * depth) >> 3]! >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        out[o + 3] = trns && trns.length === 2 && trns.readUInt16BE(0) === raw16 ? 0 : 255;
      } else {
        const idx = sample(x);
        if (!palette || idx * 3 + 2 >= palette.length) throw new Error("palette index");
        out[o] = palette[idx * 3]!; out[o + 1] = palette[idx * 3 + 1]!; out[o + 2] = palette[idx * 3 + 2]!;
        out[o + 3] = trns && idx < trns.length ? trns[idx]! : 255;
      }
    }
    prev = line;
  }
  return { width, height, data: out };
}
