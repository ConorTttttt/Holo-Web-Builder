/**
 * Image identification for the asset boundary (launcher and browser).
 * Mirrors the integrity zome (`dnas/.../integrity/.../src/image.rs`) exactly:
 * the media type comes from the file signature and full container structure,
 * never from a filename or declared type; dimensions and frame counts come from
 * headers; nothing is decoded. Every read is bounds-checked.
 *
 * Shared by Node (launcher) and the browser: erasable TypeScript only, no deps.
 */

export const ALLOWED_IMAGE_MIME = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIME)[number];

export const IMAGE_LIMITS = {
  maxBytes: 1024 * 1024,
  maxSide: 8192,
  maxPixels: 32 * 1024 * 1024,
  maxFrames: 500,
} as const;

export interface ImageInfo {
  mime: AllowedImageMime;
  width: number;
  height: number;
  frames: number;
}

export type SniffResult =
  | { ok: true; info: ImageInfo }
  | { ok: false; reason: "empty" | "too-large" | "not-an-allowed-image" | "dimensions" | "too-many-pixels" | "too-many-frames" };

class Bytes {
  readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }
  at(i: number): number {
    const v = this.b[i];
    if (v === undefined) throw new RangeError("out of bounds");
    return v;
  }
  u16be(i: number): number {
    return (this.at(i) << 8) | this.at(i + 1);
  }
  u16le(i: number): number {
    return this.at(i) | (this.at(i + 1) << 8);
  }
  u24le(i: number): number {
    return this.at(i) | (this.at(i + 1) << 8) | (this.at(i + 2) << 16);
  }
  u32be(i: number): number {
    return ((this.at(i) << 24) >>> 0) + (this.at(i + 1) << 16) + (this.at(i + 2) << 8) + this.at(i + 3);
  }
  u32le(i: number): number {
    return this.at(i) + (this.at(i + 1) << 8) + (this.at(i + 2) << 16) + ((this.at(i + 3) << 24) >>> 0);
  }
  eq(i: number, ascii: string): boolean {
    for (let k = 0; k < ascii.length; k++) if (this.at(i + k) !== ascii.charCodeAt(k)) return false;
    return true;
  }
  get length(): number {
    return this.b.length;
  }
}

function png(r: Bytes): ImageInfo | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((v, i) => r.at(i) === v) || r.u32be(8) !== 13 || !r.eq(12, "IHDR")) return null;
  let i = 8;
  let hasIdat = false;
  for (;;) {
    const len = r.u32be(i);
    const isIdat = r.eq(i + 4, "IDAT");
    const isIend = r.eq(i + 4, "IEND");
    hasIdat ||= isIdat;
    i += 12 + len;
    if (i > r.length) return null;
    if (isIend) {
      if (i !== r.length || !hasIdat) return null;
      break;
    }
  }
  return { mime: "image/png", width: r.u32be(16), height: r.u32be(20), frames: 1 };
}

function gifSkipSubblocks(r: Bytes, start: number): number {
  let i = start;
  for (;;) {
    const n = r.at(i);
    i += 1;
    if (n === 0) return i;
    i += n;
    if (i > r.length) throw new RangeError("truncated");
  }
}

function gif(r: Bytes): ImageInfo | null {
  if (!r.eq(0, "GIF87a") && !r.eq(0, "GIF89a")) return null;
  const width = r.u16le(6);
  const height = r.u16le(8);
  const packed = r.at(10);
  let i = 13;
  if (packed & 0x80) i += 3 * (1 << ((packed & 7) + 1));
  let frames = 0;
  for (;;) {
    const tag = r.at(i);
    if (tag === 0x2c) {
      const fw = r.u16le(i + 5);
      const fh = r.u16le(i + 7);
      if (fw > IMAGE_LIMITS.maxSide || fh > IMAGE_LIMITS.maxSide) return null;
      const p = r.at(i + 9);
      i += 10;
      if (p & 0x80) i += 3 * (1 << ((p & 7) + 1));
      r.at(i);
      i = gifSkipSubblocks(r, i + 1);
      frames += 1;
      if (frames > IMAGE_LIMITS.maxFrames) return { mime: "image/gif", width, height, frames };
    } else if (tag === 0x21) {
      r.at(i + 1);
      i = gifSkipSubblocks(r, i + 2);
    } else if (tag === 0x3b) {
      if (i + 1 !== r.length) return null;
      break;
    } else return null;
  }
  return frames === 0 ? null : { mime: "image/gif", width, height, frames };
}

function jpeg(r: Bytes): ImageInfo | null {
  if (r.at(0) !== 0xff || r.at(1) !== 0xd8 || r.at(2) !== 0xff) return null;
  if (r.at(r.length - 2) !== 0xff || r.at(r.length - 1) !== 0xd9) return null;
  let i = 2;
  for (;;) {
    if (r.at(i) !== 0xff) return null;
    while (r.at(i) === 0xff) i += 1;
    const m = r.at(i);
    i += 1;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) continue;
    if (m >= 0xd8 && m <= 0xda) return null;
    const len = r.u16be(i);
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { mime: "image/jpeg", height: r.u16be(i + 3), width: r.u16be(i + 5), frames: 1 };
    }
    i += len;
  }
}

function webp(r: Bytes): ImageInfo | null {
  if (!r.eq(0, "RIFF") || !r.eq(8, "WEBP")) return null;
  if (r.u32le(4) + 8 !== r.length) return null;
  let width: number;
  let height: number;
  let animated = false;
  if (r.eq(12, "VP8 ")) {
    if (r.at(23) !== 0x9d || r.at(24) !== 0x01 || r.at(25) !== 0x2a) return null;
    width = r.u16le(26) & 0x3fff;
    height = r.u16le(28) & 0x3fff;
  } else if (r.eq(12, "VP8L")) {
    if (r.at(20) !== 0x2f) return null;
    const bits = r.u32le(21);
    width = (bits & 0x3fff) + 1;
    height = ((bits >>> 14) & 0x3fff) + 1;
  } else if (r.eq(12, "VP8X")) {
    width = r.u24le(24) + 1;
    height = r.u24le(27) + 1;
    animated = (r.at(20) & 0x02) !== 0;
  } else return null;
  let i = 12;
  let frames = 0;
  while (i < r.length) {
    if (r.eq(i, "ANMF")) frames += 1;
    const size = r.u32le(i + 4);
    i += 8 + size + (size & 1);
    if (i > r.length) return null;
  }
  const n = animated ? frames : 1;
  return n === 0 ? null : { mime: "image/webp", width, height, frames: n };
}

function tryParse(fn: (r: Bytes) => ImageInfo | null, r: Bytes): ImageInfo | null {
  try {
    return fn(r);
  } catch {
    return null; // any out-of-bounds read means "not this format"
  }
}

/** Identify an allowed image from its bytes and check every resource limit. */
export function sniffImage(bytes: Uint8Array): SniffResult {
  if (bytes.length === 0) return { ok: false, reason: "empty" };
  if (bytes.length > IMAGE_LIMITS.maxBytes) return { ok: false, reason: "too-large" };
  const r = new Bytes(bytes);
  const info = tryParse(png, r) ?? tryParse(jpeg, r) ?? tryParse(gif, r) ?? tryParse(webp, r);
  if (info === null) return { ok: false, reason: "not-an-allowed-image" };
  if (info.width < 1 || info.height < 1 || info.width > IMAGE_LIMITS.maxSide || info.height > IMAGE_LIMITS.maxSide) {
    return { ok: false, reason: "dimensions" };
  }
  if (info.width * info.height > IMAGE_LIMITS.maxPixels) return { ok: false, reason: "too-many-pixels" };
  if (info.frames > IMAGE_LIMITS.maxFrames) return { ok: false, reason: "too-many-frames" };
  return { ok: true, info };
}

/** Lowercase hex SHA-256 digest pattern used for `data-asset` references. */
export const DIGEST_HEX = /^[0-9a-f]{64}$/;
