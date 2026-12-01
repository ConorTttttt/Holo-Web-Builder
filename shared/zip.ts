/**
 * A small, strict ZIP implementation for OpenWeb Studio archives (Milestone 4).
 *
 * Writer: STORED (uncompressed) entries only, fixed timestamps (1980-01-01 00:00),
 * fixed attributes, no extra fields and no comment. Identical input gives
 * byte-identical output. Images are already compressed, and project JSON is
 * at most 256 KiB, so compression would buy little and cost determinism.
 *
 * Reader: the input is UNTRUSTED. It accepts a narrow subset of PKWARE APPNOTE
 * 6.3.x and refuses everything else (docs/security/import-security.md):
 * - single disk, no ZIP64, no encryption, no comment-free ambiguity tricks;
 * - methods STORED (0) and DEFLATE (8) only;
 * - every central-directory record must agree with its local header;
 * - entries must tile the file exactly from byte 0 to the central directory: no
 *   overlap (no overlapping-entry "zip bombs") and no unaccounted bytes (no
 *   prepended stubs or hidden data); the directory must end where the end record starts;
 * - paths must be relative, normalised, printable and unique (also when compared
 *   case-insensitively), and symbolic links and special files are refused.
 * Nothing is ever written to the filesystem: entries are returned as bytes.
 *
 * Decompression limits are enforced from BOTH the declared sizes (before any
 * work) and the actual output, counted while streaming. A stream that produces
 * more than it declared, or more than the caller's limit, is aborted.
 *
 * Shared by the browser and Node (Vitest): erasable TypeScript syntax only, and
 * only platform APIs (DecompressionStream, TextDecoder).
 */

export type ZipIssue =
  | "NOT_ZIP"
  | "TOO_LARGE"
  | "TOO_MANY_ENTRIES"
  | "UNSUPPORTED"
  | "UNSAFE_PATH"
  | "DUPLICATE_PATH"
  | "SYMLINK"
  | "CORRUPT"
  | "DECOMPRESSION_LIMIT";

export type ZipFailure = { ok: false; issue: ZipIssue; path?: string };

export interface ZipEntry {
  /** Normalised path ("assets/x.png"); directory entries end with "/". */
  path: string;
  directory: boolean;
  method: 0 | 8;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  /** Offset of the entry's data (after its local header). */
  dataOffset: number;
}

export interface ZipReadLimits {
  maxArchiveBytes: number;
  maxEntries: number;
  /** Largest declared uncompressed size of any one entry. */
  maxEntryBytes: number;
  /** Largest sum of declared uncompressed sizes. */
  maxTotalBytes: number;
  /** Largest uncompressed/compressed ratio for a DEFLATE entry. */
  maxRatio: number;
}

// ---- CRC-32 (IEEE 802.3, as used by ZIP) ------------------------------------

const CRC_TABLE = ((): Uint32Array => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- paths -------------------------------------------------------------------

const MAX_PATH_BYTES = 255;

/** A safe relative path: no traversal, no absolute or drive paths, printable ASCII. */
export function checkZipPath(path: string): boolean {
  if (path.length === 0 || path.length > MAX_PATH_BYTES) return false;
  // Printable ASCII only (our archives never need more), no backslash or colon.
  if (!/^[\x21-\x7e]+$/.test(path) || /[\\:*?"<>|]/.test(path)) return false;
  if (path.startsWith("/")) return false;
  const body = path.endsWith("/") ? path.slice(0, -1) : path;
  return body.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

// ---- writer ------------------------------------------------------------------

export interface ZipWriteEntry {
  path: string;
  data: Uint8Array;
}

const DOS_DATE_1980_01_01 = 0x0021;
const UTF8_FLAG = 0x0800;
const VERSION_NEEDED = 20;
const VERSION_MADE_BY_UNIX = (3 << 8) | 20;
const REGULAR_FILE_0644 = (0o100644 << 16) >>> 0;

/** Deterministic STORED archive. Paths must already be safe and unique. */
export function writeZip(entries: readonly ZipWriteEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const seen = new Set<string>();
  const prepared = entries.map((e) => {
    if (!checkZipPath(e.path) || e.path.endsWith("/")) throw new Error("unsafe zip path");
    if (seen.has(e.path.toLowerCase())) throw new Error("duplicate zip path");
    seen.add(e.path.toLowerCase());
    return { name: enc.encode(e.path), data: e.data, crc: crc32(e.data) };
  });
  let size = 22;
  for (const p of prepared) size += 30 + p.name.length + p.data.length + 46 + p.name.length;
  if (size > 0xfffffff0 || prepared.length > 0xfffe) throw new Error("archive too large for ZIP without ZIP64");
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  let o = 0;
  const offsets: number[] = [];
  for (const p of prepared) {
    offsets.push(o);
    v.setUint32(o, 0x04034b50, true);
    v.setUint16(o + 4, VERSION_NEEDED, true);
    v.setUint16(o + 6, UTF8_FLAG, true);
    v.setUint16(o + 8, 0, true); // STORED
    v.setUint16(o + 10, 0, true); // time 00:00:00
    v.setUint16(o + 12, DOS_DATE_1980_01_01, true);
    v.setUint32(o + 14, p.crc, true);
    v.setUint32(o + 18, p.data.length, true);
    v.setUint32(o + 22, p.data.length, true);
    v.setUint16(o + 26, p.name.length, true);
    v.setUint16(o + 28, 0, true);
    out.set(p.name, o + 30);
    out.set(p.data, o + 30 + p.name.length);
    o += 30 + p.name.length + p.data.length;
  }
  const cdStart = o;
  prepared.forEach((p, i) => {
    v.setUint32(o, 0x02014b50, true);
    v.setUint16(o + 4, VERSION_MADE_BY_UNIX, true);
    v.setUint16(o + 6, VERSION_NEEDED, true);
    v.setUint16(o + 8, UTF8_FLAG, true);
    v.setUint16(o + 10, 0, true);
    v.setUint16(o + 12, 0, true);
    v.setUint16(o + 14, DOS_DATE_1980_01_01, true);
    v.setUint32(o + 16, p.crc, true);
    v.setUint32(o + 20, p.data.length, true);
    v.setUint32(o + 24, p.data.length, true);
    v.setUint16(o + 28, p.name.length, true);
    v.setUint16(o + 30, 0, true); // extra
    v.setUint16(o + 32, 0, true); // comment
    v.setUint16(o + 34, 0, true); // disk
    v.setUint16(o + 36, 0, true); // internal attributes
    v.setUint32(o + 38, REGULAR_FILE_0644, true);
    v.setUint32(o + 42, offsets[i]!, true);
    out.set(p.name, o + 46);
    o += 46 + p.name.length;
  });
  const cdSize = o - cdStart;
  v.setUint32(o, 0x06054b50, true);
  v.setUint16(o + 4, 0, true);
  v.setUint16(o + 6, 0, true);
  v.setUint16(o + 8, prepared.length, true);
  v.setUint16(o + 10, prepared.length, true);
  v.setUint32(o + 12, cdSize, true);
  v.setUint32(o + 16, cdStart, true);
  v.setUint16(o + 20, 0, true);
  return out;
}

// ---- reader: directory -------------------------------------------------------

const fail = (issue: ZipIssue, path?: string): ZipFailure => (path === undefined ? { ok: false, issue } : { ok: false, issue, path });

const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;

/**
 * Parse and check the archive structure WITHOUT decompressing anything.
 * Returns the entries in central-directory order.
 */
export function readZipDirectory(bytes: Uint8Array, limits: ZipReadLimits): { ok: true; entries: ZipEntry[] } | ZipFailure {
  const len = bytes.length;
  if (len > limits.maxArchiveBytes) return fail("TOO_LARGE");
  if (len < 22) return fail("NOT_ZIP");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // End of central directory: the record whose comment runs exactly to the end of the file.
  let eocd = -1;
  for (let p = len - 22; p >= Math.max(0, len - 22 - 0xffff); p--) {
    if (v.getUint32(p, true) === 0x06054b50 && p + 22 + v.getUint16(p + 20, true) === len) {
      eocd = p;
      break;
    }
  }
  if (eocd < 0) return fail("NOT_ZIP");
  if (eocd >= 20 && v.getUint32(eocd - 20, true) === 0x07064b50) return fail("UNSUPPORTED"); // ZIP64 locator
  const disk = v.getUint16(eocd + 4, true);
  const cdDisk = v.getUint16(eocd + 6, true);
  const countDisk = v.getUint16(eocd + 8, true);
  const count = v.getUint16(eocd + 10, true);
  const cdSize = v.getUint32(eocd + 12, true);
  const cdOffset = v.getUint32(eocd + 16, true);
  if (disk !== 0 || cdDisk !== 0 || countDisk !== count) return fail("UNSUPPORTED");
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return fail("UNSUPPORTED");
  if (count > limits.maxEntries) return fail("TOO_MANY_ENTRIES");
  // The central directory must end exactly where the end record starts.
  if (cdOffset + cdSize !== eocd) return fail("CORRUPT");

  const dec = new TextDecoder("utf-8", { fatal: true });
  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  const ranges: Array<[number, number, string]> = [];
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > eocd || v.getUint32(p, true) !== 0x02014b50) return fail("CORRUPT");
    const madeBy = v.getUint16(p + 4, true);
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const diskStart = v.getUint16(p + 34, true);
    const external = v.getUint32(p + 38, true);
    const localOffset = v.getUint32(p + 42, true);
    const next = p + 46 + nameLen + extraLen + commentLen;
    if (next > eocd) return fail("CORRUPT");
    const nameBytes = bytes.subarray(p + 46, p + 46 + nameLen);
    let path: string;
    try {
      path = dec.decode(nameBytes);
    } catch {
      return fail("UNSAFE_PATH");
    }
    if (!checkZipPath(path)) return fail("UNSAFE_PATH", printable(path));
    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0 || (flags & 0x2000) !== 0) return fail("UNSUPPORTED", path);
    if (method !== 0 && method !== 8) return fail("UNSUPPORTED", path);
    if (csize === 0xffffffff || usize === 0xffffffff || localOffset === 0xffffffff || diskStart !== 0) return fail("UNSUPPORTED", path);
    // File type from Unix mode bits (only when the archive was made on Unix).
    if (madeBy >>> 8 === 3) {
      const type = (external >>> 16) & S_IFMT;
      if (type === S_IFLNK) return fail("SYMLINK", path);
      if (type !== 0 && type !== S_IFREG && type !== S_IFDIR) return fail("UNSUPPORTED", path);
    }
    const directory = path.endsWith("/");
    if (directory && (usize !== 0 || csize > 2)) return fail("CORRUPT", path);
    const key = path.toLowerCase().replace(/\/$/, "");
    if (seen.has(key)) return fail("DUPLICATE_PATH", path);
    seen.add(key);
    if (usize > limits.maxEntryBytes) return fail("DECOMPRESSION_LIMIT", path);
    total += usize;
    if (total > limits.maxTotalBytes) return fail("DECOMPRESSION_LIMIT", path);
    if (method === 0 && csize !== usize) return fail("CORRUPT", path);
    if (method === 8 && usize > 0 && (csize === 0 || usize / csize > limits.maxRatio)) return fail("DECOMPRESSION_LIMIT", path);

    // Local header must agree with the central record.
    if (localOffset + 30 > cdOffset || v.getUint32(localOffset, true) !== 0x04034b50) return fail("CORRUPT", path);
    const lFlags = v.getUint16(localOffset + 6, true);
    const lMethod = v.getUint16(localOffset + 8, true);
    const lCrc = v.getUint32(localOffset + 14, true);
    const lCsize = v.getUint32(localOffset + 18, true);
    const lUsize = v.getUint32(localOffset + 22, true);
    const lNameLen = v.getUint16(localOffset + 26, true);
    const lExtraLen = v.getUint16(localOffset + 28, true);
    if (lFlags !== flags || lMethod !== method || lNameLen !== nameLen) return fail("CORRUPT", path);
    const lName = bytes.subarray(localOffset + 30, localOffset + 30 + lNameLen);
    if (!equalBytes(lName, nameBytes)) return fail("CORRUPT", path);
    const descriptor = (flags & 0x0008) !== 0;
    if (descriptor) {
      if ((lCrc !== 0 && lCrc !== crc) || (lCsize !== 0 && lCsize !== csize) || (lUsize !== 0 && lUsize !== usize)) return fail("CORRUPT", path);
    } else if (lCrc !== crc || lCsize !== csize || lUsize !== usize) return fail("CORRUPT", path);
    const dataOffset = localOffset + 30 + lNameLen + lExtraLen;
    let end = dataOffset + csize;
    if (end > cdOffset) return fail("CORRUPT", path);
    // A data descriptor follows the data: 12 bytes, or 16 with its optional signature.
    if (descriptor) end += end + 4 <= cdOffset && v.getUint32(end, true) === 0x08074b50 ? 16 : 12;
    if (end > cdOffset) return fail("CORRUPT", path);
    ranges.push([localOffset, end, path]);
    entries.push({ path, directory, method: method as 0 | 8, crc32: crc, compressedSize: csize, uncompressedSize: usize, dataOffset });
    p = next;
  }
  if (p !== eocd) return fail("CORRUPT");
  // The entries must tile the file exactly, from byte 0 to the central directory:
  // no two entries share bytes (overlapping-entry bombs), and no byte is
  // unaccounted for (no prepended stubs, polyglots or hidden payloads between entries).
  ranges.sort((a, b) => a[0] - b[0]);
  let at = 0;
  for (const [start, end, path] of ranges) {
    if (start !== at) return fail("CORRUPT", path);
    at = end;
  }
  if (at !== cdOffset) return fail("CORRUPT");
  return { ok: true, entries };
}

// ---- reader: one entry -------------------------------------------------------

/**
 * Decompress one entry, counting the output while it streams. Aborts as soon as
 * the output exceeds the declared size or `maxBytes`. Verifies size and CRC-32.
 */
export async function extractZipEntry(bytes: Uint8Array, entry: ZipEntry, maxBytes: number): Promise<{ ok: true; data: Uint8Array } | ZipFailure> {
  if (entry.directory) return { ok: true, data: new Uint8Array(0) };
  const limit = Math.min(maxBytes, entry.uncompressedSize);
  if (entry.uncompressedSize > maxBytes) return fail("DECOMPRESSION_LIMIT", entry.path);
  const raw = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  let data: Uint8Array;
  if (entry.method === 0) {
    data = raw.slice();
  } else {
    const r = await inflateBounded(raw, limit);
    if (!r.ok) return fail(r.issue, entry.path);
    data = r.data;
  }
  if (data.length !== entry.uncompressedSize) return fail("CORRUPT", entry.path);
  if (crc32(data) !== entry.crc32) return fail("CORRUPT", entry.path);
  return { ok: true, data };
}

async function inflateBounded(input: Uint8Array, limit: number): Promise<{ ok: true; data: Uint8Array } | { ok: false; issue: ZipIssue }> {
  let ds: DecompressionStream;
  try {
    ds = new DecompressionStream("deflate-raw");
  } catch {
    return { ok: false, issue: "UNSUPPORTED" };
  }
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  // Feed the input without awaiting: backpressure is handled by the stream, and
  // errors surface through the reader below.
  const feeding = (async () => {
    try {
      await writer.write(input as Uint8Array<ArrayBuffer>);
      await writer.close();
    } catch {
      /* reported by the reader */
    }
  })();
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > limit) {
        await reader.cancel().catch(() => undefined);
        await writer.abort().catch(() => undefined);
        return { ok: false, issue: "DECOMPRESSION_LIMIT" };
      }
      chunks.push(value);
    }
  } catch {
    await writer.abort().catch(() => undefined);
    return { ok: false, issue: "CORRUPT" };
  }
  await feeding;
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return { ok: true, data: out };
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Paths from untrusted archives appear in diagnostics only in a bounded, printable form. */
function printable(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, "?").slice(0, 80);
}
