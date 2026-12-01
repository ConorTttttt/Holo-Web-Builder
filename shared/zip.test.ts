import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { craftZip } from "../ui/tests/fixtures/archives/craft.ts";
import { checkZipPath, crc32, extractZipEntry, readZipDirectory, writeZip, type ZipReadLimits } from "./zip.ts";

const enc = new TextEncoder();
const LIMITS: ZipReadLimits = { maxArchiveBytes: 1 << 24, maxEntries: 50, maxEntryBytes: 1 << 20, maxTotalBytes: 4 << 20, maxRatio: 1100 };

describe("crc32", () => {
  it("matches the standard check value", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe("paths", () => {
  it.each(["manifest.json", "assets/a.png", "assets/", "a/b/c.txt"])("accepts %s", (p) => expect(checkZipPath(p)).toBe(true));
  it.each(["", "/abs", "../x", "a/../b", "a//b", "./a", "a\\b", "C:/x", "a b", "a\u0000b", "é.png", "x".repeat(256), "a/./b", "a:b"])("refuses %j", (p) => expect(checkZipPath(p)).toBe(false));
});

describe("writer", () => {
  const entries = [
    { path: "manifest.json", data: enc.encode('{"a":1}') },
    { path: "assets/x.png", data: new Uint8Array([1, 2, 3]) },
  ];
  it("is deterministic and readable by a standard inflater-free reader", async () => {
    const a = writeZip(entries);
    const b = writeZip(entries.map((e) => ({ path: e.path, data: e.data.slice() })));
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const dir = readZipDirectory(a, LIMITS);
    expect(dir.ok).toBe(true);
    if (!dir.ok) return;
    expect(dir.entries.map((e) => e.path)).toEqual(["manifest.json", "assets/x.png"]);
    const x = await extractZipEntry(a, dir.entries[1]!, 100);
    expect(x.ok && [...x.data]).toEqual([1, 2, 3]);
  });
  it("uses fixed timestamps and regular-file attributes (no host or time leaks)", () => {
    const z = writeZip(entries);
    const v = new DataView(z.buffer);
    expect(v.getUint16(10, true)).toBe(0); // time
    expect(v.getUint16(12, true)).toBe(0x21); // 1980-01-01
    expect(new TextDecoder().decode(z)).not.toMatch(/\/home|\/mnt|\/tmp|\.dev/);
  });
  it("refuses unsafe or duplicate paths", () => {
    expect(() => writeZip([{ path: "../x", data: new Uint8Array() }])).toThrow();
    expect(() => writeZip([{ path: "a", data: new Uint8Array() }, { path: "A", data: new Uint8Array() }])).toThrow();
  });
});

describe("reader refuses hostile structure", () => {
  const ok = [{ name: "a.txt", data: "hello" }];
  const issue = (bytes: Uint8Array, limits = LIMITS): string => {
    const d = readZipDirectory(bytes, limits);
    return d.ok ? "OK" : d.issue;
  };
  it("accepts a plain archive", () => expect(issue(craftZip(ok))).toBe("OK"));
  it("not a zip", () => expect(issue(enc.encode("hello world, not a zip at all"))).toBe("NOT_ZIP"));
  it("archive over the size limit (before parsing)", () => expect(issue(craftZip(ok), { ...LIMITS, maxArchiveBytes: 10 })).toBe("TOO_LARGE"));
  it("too many entries (from the end record, before parsing entries)", () => expect(issue(craftZip(Array.from({ length: 51 }, (_, i) => ({ name: `f${i}`, data: "" }))))).toBe("TOO_MANY_ENTRIES"));
  it("traversal", () => expect(issue(craftZip([{ name: "../x", data: "" }]))).toBe("UNSAFE_PATH"));
  it("symlink", () => expect(issue(craftZip([{ name: "l", data: "/etc", mode: 0o120777 }]))).toBe("SYMLINK"));
  it("device file", () => expect(issue(craftZip([{ name: "d", data: "", mode: 0o020644 }]))).toBe("UNSUPPORTED"));
  it("duplicate (exact and case-insensitive)", () => {
    expect(issue(craftZip([...ok, ...ok]))).toBe("DUPLICATE_PATH");
    expect(issue(craftZip([...ok, { name: "A.TXT", data: "" }]))).toBe("DUPLICATE_PATH");
  });
  it("encrypted", () => expect(issue(craftZip([{ name: "a", data: "x", flags: 0x0801 }]))).toBe("UNSUPPORTED"));
  it("zip64", () => expect(issue(craftZip(ok, { zip64Locator: true }))).toBe("UNSUPPORTED"));
  it("declared size over the per-entry limit (before decompression)", () => expect(issue(craftZip([{ name: "a", data: "x", declaredSize: 2 << 20 }]))).toBe("DECOMPRESSION_LIMIT"));
  it("declared total over the limit", () => expect(issue(craftZip([{ name: "a", data: new Uint8Array(1 << 20), method: 8 }, { name: "b", data: new Uint8Array(1 << 20), method: 8 }]), { ...LIMITS, maxTotalBytes: 1 << 20 })).toBe("DECOMPRESSION_LIMIT"));
  it("extreme declared ratio", () => expect(issue(craftZip([{ name: "a", data: new Uint8Array(1 << 20), method: 8 }]), { ...LIMITS, maxRatio: 100 })).toBe("DECOMPRESSION_LIMIT"));
  it("overlapping entries", () => expect(issue(craftZip([...ok, { name: "b.txt", data: "hello", localOf: 0 }]))).toBe("CORRUPT"));
  it("local header disagrees with the directory", () => {
    const z = craftZip(ok);
    z[30] = "b".charCodeAt(0); // local name "a.txt" -> "b.txt"
    expect(issue(z)).toBe("CORRUPT");
  });
  it("data before the archive", () => expect(issue(craftZip(ok, { prefix: enc.encode("junk") }))).toBe("CORRUPT"));
  it("trailing comment is fine; garbage after the end record is not", () => {
    expect(issue(craftZip(ok, { comment: "made by a tool" }))).toBe("OK");
    const z = craftZip(ok);
    expect(issue(new Uint8Array([...z, 1, 2, 3]))).toBe("NOT_ZIP");
  });
});

describe("bounded decompression", () => {
  it("inflates DEFLATE entries and verifies CRC and size", async () => {
    const text = "openweb ".repeat(1000);
    const z = craftZip([{ name: "a", data: text, method: 8 }]);
    const d = readZipDirectory(z, LIMITS);
    if (!d.ok) throw new Error(d.issue);
    const x = await extractZipEntry(z, d.entries[0]!, 1 << 20);
    expect(x.ok && new TextDecoder().decode(x.data)).toBe(text);
  });
  it("aborts a stream that produces more than it declared (does not trust metadata)", async () => {
    const z = craftZip([{ name: "a", data: new Uint8Array(8 << 20), method: 8, declaredSize: 1000 }]);
    const d = readZipDirectory(z, { ...LIMITS, maxRatio: 1e9 });
    if (!d.ok) throw new Error(d.issue);
    const x = await extractZipEntry(z, d.entries[0]!, 1 << 20);
    expect(x.ok ? "OK" : x.issue).toBe("DECOMPRESSION_LIMIT");
  });
  it("refuses when the caller's limit is lower than the declared size", async () => {
    const z = craftZip([{ name: "a", data: "x".repeat(5000), method: 8 }]);
    const d = readZipDirectory(z, LIMITS);
    if (!d.ok) throw new Error(d.issue);
    const x = await extractZipEntry(z, d.entries[0]!, 100);
    expect(x.ok ? "OK" : x.issue).toBe("DECOMPRESSION_LIMIT");
  });
  it("detects CRC corruption and truncated DEFLATE data", async () => {
    const bad = craftZip([{ name: "a", data: "hello", declaredCrc: 1 }]);
    const d1 = readZipDirectory(bad, LIMITS);
    if (!d1.ok) throw new Error(d1.issue);
    const x1 = await extractZipEntry(bad, d1.entries[0]!, 100);
    expect(x1.ok ? "OK" : x1.issue).toBe("CORRUPT");
    const short = craftZip([{ name: "a", data: "hello hello hello", method: 8, declaredSize: 40 }]);
    const d2 = readZipDirectory(short, LIMITS);
    if (!d2.ok) throw new Error(d2.issue);
    const x2 = await extractZipEntry(short, d2.entries[0]!, 100);
    expect(x2.ok ? "OK" : x2.issue).toBe("CORRUPT");
  });
  it("round-trips through the platform inflater the same way zlib does", () => {
    // Sanity check that the crafter's DEFLATE data is standard raw DEFLATE.
    const z = craftZip([{ name: "a", data: "abcabcabc", method: 8 }]);
    const d = readZipDirectory(z, LIMITS);
    if (!d.ok) throw new Error(d.issue);
    const e = d.entries[0]!;
    expect(new TextDecoder().decode(inflateRawSync(z.subarray(e.dataOffset, e.dataOffset + e.compressedSize)))).toBe("abcabcabc");
  });
});

describe("reader: each structural property in isolation", () => {
  const issue = (bytes: Uint8Array): string => {
    const d = readZipDirectory(bytes, LIMITS);
    return d.ok ? "OK" : d.issue;
  };
  const patchCentral = (z: Uint8Array, off: number, value: number, size: 2 | 4): Uint8Array => {
    const out = z.slice();
    const v = new DataView(out.buffer);
    for (let i = 0; i + 4 <= out.length; i++) {
      if (v.getUint32(i, true) === 0x02014b50) {
        if (size === 2) v.setUint16(i + off, value, true);
        else v.setUint32(i + off, value, true);
        break;
      }
    }
    return out;
  };
  const one = craftZip([{ name: "a.txt", data: "hello world" }]);
  it("central CRC differs from the local header", () => expect(issue(patchCentral(one, 16, 0xdeadbeef, 4))).toBe("CORRUPT"));
  it("central compressed size differs from the local header", () => expect(issue(patchCentral(one, 20, 5, 4))).toBe("CORRUPT"));
  it("central uncompressed size differs from the local header", () => expect(issue(patchCentral(one, 24, 5, 4))).toBe("CORRUPT"));
  it("central method differs from the local header", () => expect(issue(patchCentral(one, 10, 8, 2))).toBe("CORRUPT"));
  it("STORED entry whose sizes disagree with each other", () => expect(issue(craftZip([{ name: "a", data: "hello", declaredSize: 3 }]))).toBe("CORRUPT"));
  it("entry data running past the central directory", () => expect(issue(craftZip([{ name: "a", data: "hello", declaredSize: 4000 }]))).toBe("CORRUPT"));
  it("unsupported compression method (bzip2 = 12)", () => expect(issue(patchCentral(craftZip([{ name: "a", data: "x" }]), 10, 12, 2).map((b, i, arr) => (i === 8 && arr[0] === 0x50 ? 12 : b)))).toBe("UNSUPPORTED"));
  it("truncated anywhere: never accepted", () => {
    const z = craftZip([{ name: "a.txt", data: "hello world" }, { name: "b.txt", data: "more" }]);
    for (let n = 0; n < z.length; n++) expect(issue(z.slice(0, n)), `cut at ${n}`).not.toBe("OK");
  });
  it("ambiguous: the same file twice under one name, and names differing only by case", () => {
    expect(issue(craftZip([{ name: "x/y", data: "1" }, { name: "x/y", data: "2" }]))).toBe("DUPLICATE_PATH");
    expect(issue(craftZip([{ name: "x/", data: "" }, { name: "X", data: "2" }]))).toBe("DUPLICATE_PATH");
  });
  it("non-UTF-8 file names", () => {
    const z = craftZip([{ name: "abc", data: "1" }]);
    const bad = z.slice();
    // Replace "abc" in both headers with an invalid UTF-8 sequence.
    for (let i = 0; i + 3 <= bad.length; i++) if (bad[i] === 0x61 && bad[i + 1] === 0x62 && bad[i + 2] === 0x63) bad.set([0xc3, 0x28, 0x63], i);
    expect(issue(bad)).toBe("UNSAFE_PATH");
  });
  it("malformed DEFLATE data is reported as corrupt, not crashed on", async () => {
    // A valid structure whose DEFLATE payload is garbage.
    const garbage = craftZip([{ name: "a", data: "not deflate at all, just text", method: 0 }]);
    const v = new DataView(garbage.buffer);
    v.setUint16(8, 8, true); // local method -> DEFLATE
    for (let i = 0; i + 4 <= garbage.length; i++) if (v.getUint32(i, true) === 0x02014b50) v.setUint16(i + 10, 8, true);
    const d = readZipDirectory(garbage, LIMITS);
    if (!d.ok) throw new Error(d.issue);
    const x = await extractZipEntry(garbage, d.entries[0]!, 1000);
    expect(x.ok ? "OK" : x.issue).toBe("CORRUPT");
  });
});
