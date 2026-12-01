/**
 * Test-only ZIP crafter for hostile archives. Unlike shared/zip.ts's writer, it
 * can lie: declared sizes, CRCs, flags, Unix modes, offsets, duplicate names,
 * ZIP64 markers and DEFLATE data are all under the caller's control.
 * Used by Vitest and by generate.ts (which writes the committed fixtures).
 */
import { deflateRawSync } from "node:zlib";
import { crc32 } from "../../../../shared/zip.ts";

export interface CraftEntry {
  name: string;
  data: Uint8Array | string;
  method?: 0 | 8;
  /** Override what the headers declare. */
  declaredSize?: number;
  declaredCrc?: number;
  flags?: number;
  /** Unix mode (e.g. 0o120777 for a symlink); made-by is Unix when set. */
  mode?: number;
  /** Point this central record at another entry's local header (index). */
  localOf?: number;
  /** Only in the central directory (no local header/data). */
  centralOnly?: boolean;
}

export interface CraftOptions {
  prefix?: Uint8Array;
  zip64Locator?: boolean;
  comment?: string;
  /** Cut the result to this many bytes. */
  truncate?: number;
}

const enc = new TextEncoder();
const bytes = (d: Uint8Array | string): Uint8Array => (typeof d === "string" ? enc.encode(d) : d);

export function craftZip(entries: CraftEntry[], opts: CraftOptions = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  let offset = 0;
  const push = (b: Uint8Array): void => {
    parts.push(b);
    offset += b.length;
  };
  if (opts.prefix) push(opts.prefix);
  const locals: Array<{ offset: number; name: Uint8Array; crc: number; csize: number; usize: number; method: number; flags: number }> = [];
  for (const e of entries) {
    const raw = bytes(e.data);
    const method = e.method ?? 0;
    const stored = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw;
    const name = enc.encode(e.name);
    const crc = e.declaredCrc ?? crc32(raw);
    const usize = e.declaredSize ?? raw.length;
    const csize = method === 0 ? (e.declaredSize ?? stored.length) : stored.length;
    const flags = e.flags ?? 0x0800;
    const rec = { offset, name, crc, csize, usize, method, flags };
    locals.push(rec);
    if (e.centralOnly) continue;
    const h = new Uint8Array(30);
    const v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, flags, true);
    v.setUint16(8, method, true);
    v.setUint16(12, 0x21, true);
    v.setUint32(14, crc, true);
    v.setUint32(18, csize, true);
    v.setUint32(22, usize, true);
    v.setUint16(26, name.length, true);
    push(h);
    push(name);
    push(stored);
  }
  const cdStart = offset;
  entries.forEach((e, i) => {
    const l = locals[e.localOf ?? i]!;
    const own = locals[i]!;
    const h = new Uint8Array(46);
    const v = new DataView(h.buffer);
    v.setUint32(0, 0x02014b50, true);
    v.setUint16(4, e.mode !== undefined ? (3 << 8) | 20 : 20, true);
    v.setUint16(6, 20, true);
    v.setUint16(8, own.flags, true);
    v.setUint16(10, own.method, true);
    v.setUint16(14, 0x21, true);
    v.setUint32(16, own.crc, true);
    v.setUint32(20, own.csize, true);
    v.setUint32(24, own.usize, true);
    v.setUint16(28, own.name.length, true);
    v.setUint32(38, e.mode !== undefined ? (e.mode << 16) >>> 0 : 0, true);
    v.setUint32(42, l.offset, true);
    push(h);
    push(own.name);
  });
  const cdSize = offset - cdStart;
  if (opts.zip64Locator) {
    const z = new Uint8Array(20);
    new DataView(z.buffer).setUint32(0, 0x07064b50, true);
    push(z);
  }
  const comment = enc.encode(opts.comment ?? "");
  const end = new Uint8Array(22);
  const v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, entries.length, true);
  v.setUint16(10, entries.length, true);
  v.setUint32(12, cdSize, true);
  v.setUint32(16, opts.zip64Locator ? cdStart : cdStart, true);
  v.setUint16(20, comment.length, true);
  push(end);
  push(comment);
  const out = new Uint8Array(offset);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return opts.truncate !== undefined ? out.slice(0, opts.truncate) : out;
}
