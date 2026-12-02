/**
 * IMP-1B optimiser: strict container inspection of a STILL PNG (≤ 8-bit) or WebP, before any
 * decoder allocation. Used in the isolated child (input and own output) and, independently, by
 * the launcher host on the reply. Refuses APNG, animated WebP, 16-bit PNG, bad CRCs, truncated or
 * trailing data, unknown critical chunks, dimension disagreements and over-limit dimensions.
 * Reports colour signalling and other metadata separately (both are stripped by re-encoding).
 */
import { crc32 } from "node:zlib";
import { OPT, dimensionsOk, type Dimensions, type Format, type Reason } from "../../../shared/optimise-protocol.ts";

export class Refusal extends Error {
  readonly reason: Reason;
  constructor(reason: Reason) {
    super(reason);
    this.reason = reason;
  }
}
const invalid = (): never => {
  throw new Refusal("invalid_image");
};
const unsupported = (): never => {
  throw new Refusal("unsupported_image");
};
export interface ContainerFacts extends Dimensions {
  format: Format;
  colourProfile: boolean;
  metadata: boolean;
}
const COLOUR_PNG = new Set(["iCCP", "sRGB", "gAMA", "cHRM", "cICP", "mDCV", "cLLI"]);
const RASTER_PNG = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function inspectRaster(b: Buffer, maxBytes: number = OPT.inputBytes): ContainerFacts {
  if (b.length < 12 || b.length > maxBytes) invalid();
  if (b.subarray(0, 8).equals(SIG)) return png(b);
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return webp(b);
  return unsupported();
}

function png(b: Buffer): ContainerFacts {
  let i = 8;
  let count = 0;
  let w = 0;
  let h = 0;
  let seenIDAT = false;
  let endedIDAT = false;
  let colourProfile = false;
  let metadata = false;
  let colourType = -1;
  let seenPLTE = false;
  let seenTRNS = false;
  while (i < b.length) {
    if (++count > OPT.maxChunks || i + 12 > b.length) invalid();
    const len = b.readUInt32BE(i);
    const end = i + 12 + len;
    if (len > 0x7fffffff || end > b.length) invalid();
    const tag = b.toString("latin1", i + 4, i + 8);
    const p = i + 8;
    if (!/^[A-Za-z]{4}$/.test(tag) || /[a-z]/.test(tag[2]!) || crc32(b.subarray(i + 4, end - 4)) !== b.readUInt32BE(end - 4)) invalid();
    if (count === 1 && tag !== "IHDR") invalid();
    if (tag === "IHDR") {
      if (count !== 1 || len !== 13) invalid();
      w = b.readUInt32BE(p);
      h = b.readUInt32BE(p + 4);
      if (w === 0 || h === 0) invalid();
      if (!dimensionsOk(w, h)) throw new Refusal("input_limit");
      const depth = b[p + 8]!;
      colourType = b[p + 9]!;
      if (depth === 16) unsupported();
      const allowed: Record<number, number[]> = { 0: [1, 2, 4, 8], 2: [8], 3: [1, 2, 4, 8], 4: [8], 6: [8] };
      if (!allowed[colourType]?.includes(depth) || b[p + 10] !== 0 || b[p + 11] !== 0 || ![0, 1].includes(b[p + 12]!)) invalid();
    } else if (["acTL", "fcTL", "fdAT"].includes(tag)) unsupported();
    else if (tag === "PLTE") {
      if (seenPLTE || seenIDAT || len < 3 || len > 768 || len % 3 !== 0 || colourType === 0 || colourType === 4) invalid();
      seenPLTE = true;
    } else if (tag === "tRNS") {
      if (seenTRNS || seenIDAT || [4, 6].includes(colourType) || (colourType === 3 && !seenPLTE)) invalid();
      seenTRNS = true;
    } else if (tag === "IDAT") {
      if (endedIDAT || (colourType === 3 && !seenPLTE)) invalid();
      seenIDAT = true;
    } else if (tag === "IEND") {
      if (len !== 0 || !seenIDAT || end !== b.length) invalid();
      return { format: "png", width: w, height: h, colourProfile, metadata };
    } else if (!RASTER_PNG.has(tag)) {
      if (/^[A-Z]/.test(tag)) unsupported(); // unknown critical chunk
      if (COLOUR_PNG.has(tag)) colourProfile = true;
      else metadata = true;
    }
    if (seenIDAT && tag !== "IDAT") endedIDAT = true;
    i = end;
  }
  return invalid();
}

function webp(b: Buffer): ContainerFacts {
  if (b.readUInt32LE(4) + 8 !== b.length) invalid();
  let i = 12;
  let count = 0;
  let w = 0;
  let h = 0;
  let xw = 0;
  let xh = 0;
  let colourProfile = false;
  let metadata = false;
  let flags = 0;
  let extended = false;
  let alpha = false;
  let kind = "";
  const seen = new Set<string>();
  while (i < b.length) {
    if (++count > OPT.maxChunks || i + 8 > b.length) invalid();
    const tag = b.toString("latin1", i, i + 4);
    const len = b.readUInt32LE(i + 4);
    const p = i + 8;
    const end = p + len + (len & 1);
    if (end > b.length || (len & 1 && b[end - 1] !== 0) || seen.has(tag)) invalid();
    seen.add(tag);
    if (tag === "ANIM" || tag === "ANMF") unsupported();
    if (tag === "VP8X") {
      if (count !== 1 || len !== 10) invalid();
      extended = true;
      flags = b[p]!;
      if (flags & 2) unsupported(); // animation flag
      if (flags & 0xc1 || b[p + 1] || b[p + 2] || b[p + 3]) invalid();
      xw = b.readUIntLE(p + 4, 3) + 1;
      xh = b.readUIntLE(p + 7, 3) + 1;
      if (!dimensionsOk(xw, xh)) throw new Refusal("input_limit");
    } else if (tag === "VP8L") {
      if (kind || len < 5 || b[p] !== 0x2f) invalid();
      kind = tag;
      const v = b.readUInt32LE(p + 1);
      if (v >>> 29) invalid();
      w = (v & 0x3fff) + 1;
      h = ((v >>> 14) & 0x3fff) + 1;
      if (alpha) invalid();
    } else if (tag === "VP8 ") {
      if (kind || len < 10 || b[p]! & 1 || !b.subarray(p + 3, p + 6).equals(Buffer.from([0x9d, 1, 0x2a]))) invalid();
      kind = tag;
      w = b.readUInt16LE(p + 6) & 0x3fff;
      h = b.readUInt16LE(p + 8) & 0x3fff;
    } else if (tag === "ALPH") {
      if (!extended || kind || len < 1) invalid();
      alpha = true;
    } else if (tag === "ICCP") {
      if (!extended || kind) invalid();
      colourProfile = true;
    } else if (tag === "EXIF" || tag === "XMP ") {
      if (!extended || !kind) invalid();
      metadata = true;
    } else metadata = true;
    i = end;
  }
  if (!kind) invalid();
  if (!dimensionsOk(w, h)) throw new Refusal("input_limit");
  if (extended && (w !== xw || h !== xh || Boolean(flags & 32) !== colourProfile || Boolean(flags & 8) !== seen.has("EXIF") || Boolean(flags & 4) !== seen.has("XMP "))) invalid();
  if (!extended && count !== 1) invalid();
  return { format: "webp", width: w, height: h, colourProfile, metadata };
}
