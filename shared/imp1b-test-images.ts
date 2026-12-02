/**
 * IMP-1B TEST FIXTURES ONLY (never imported by product code): deterministic synthetic PNGs built
 * from the PNG specification with node:zlib. No external fixture, no image encoder dependency,
 * no decode of a bomb (header-only fixtures never carry real pixel data).
 */
import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
export function crc32(b: Uint8Array): number {
  let crc = 0xffffffff;
  for (const v of b) {
    crc ^= v;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function chunk(tag: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(tag, "latin1"), data]);
  return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
}
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const ihdr = (w: number, h: number, depth = 8, type = 6) => chunk("IHDR", Buffer.concat([u32(w), u32(h), Buffer.from([depth, type, 0, 0, 0])]));

export interface PngOptions {
  /** Some pixels partly transparent, and some FULLY transparent with non-zero RGB (hidden colour). */
  alpha?: boolean;
  /** Pseudo-random RGB (incompressible). */
  noisy?: boolean;
  /** zlib level of the IDAT stream (0 = stored, makes big files). */
  level?: number;
  /** Bytes of an ancillary tEXt chunk (metadata). */
  metadataBytes?: number;
  /** Add a gAMA chunk (colour signalling). */
  gamma?: boolean;
  /** Seed for the deterministic pattern. */
  seed?: number;
}
export function rgbaPattern(w: number, h: number, o: PngOptions = {}): Uint8Array {
  if (w * h > 4_194_304 || w < 1 || h < 1) throw new Error("fixture allocation limit");
  const out = new Uint8Array(w * h * 4);
  let s = (o.seed ?? 0x13579bdf) | 0 || 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        out[i + c] = o.noisy ? s & 255 : (Math.floor(x / 7) * 41 + Math.floor(y / 11) * 67 + c * 73) & 255;
      }
      out[i + 3] = !o.alpha ? 255 : (x + y) % 5 === 0 ? 0 : (x + y) % 4 === 0 ? 64 : 255;
    }
  }
  return out;
}
/** Encode RGBA (colour type 6, 8-bit) exactly as given, including RGB under alpha 0. */
export function encodePng(w: number, h: number, rgba: Uint8Array, o: PngOptions = {}): Buffer {
  const raw = Buffer.alloc(h * (1 + 4 * w));
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (1 + 4 * w) + 1);
  const extra: Buffer[] = [];
  if (o.gamma) extra.push(chunk("gAMA", u32(45455)));
  if (o.metadataBytes) extra.push(chunk("tEXt", Buffer.concat([Buffer.from("Comment\0"), Buffer.alloc(o.metadataBytes, 65)])));
  return Buffer.concat([SIG, ihdr(w, h), ...extra, chunk("IDAT", deflateSync(raw, { level: o.level ?? 9 })), chunk("IEND", Buffer.alloc(0))]);
}
export const png = (w: number, h: number, o: PngOptions = {}): Buffer => encodePng(w, h, rgbaPattern(w, h, o), o);
/** Valid container and CRCs with arbitrary declared dimensions; NO real pixel data. */
export function headerOnlyPng(w: number, h: number, depth = 8, type = 6): Buffer {
  return Buffer.concat([SIG, ihdr(w, h, depth, type), chunk("IDAT", Buffer.from([0, 1, 2, 3, 4])), chunk("IEND", Buffer.alloc(0))]);
}
/** An APNG marker chunk before IDAT (animated PNG). */
export function apng(w: number, h: number): Buffer {
  const p = png(w, h);
  const actl = chunk("acTL", Buffer.concat([u32(1), u32(0)]));
  return Buffer.concat([p.subarray(0, 33), actl, p.subarray(33)]);
}
/** Flip one byte inside the IDAT data (CRC then fails). */
export function corruptCrc(p: Buffer): Buffer {
  const b = Buffer.from(p);
  b[45] = b[45]! ^ 0xff;
  return b;
}
export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
export function asset(data: Uint8Array, w: number, h: number) {
  return { sha256: sha256(data), mime: "image/png" as const, data: new Uint8Array(data), width: w, height: h };
}
