import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { maliciousCases } from "../../tests/fixtures/archives/generate.ts";
import { sample } from "../../tests/fixtures/archives/sample.ts";
import { serializeProject } from "../project/validate.ts";
import { BACKUP_LIMITS, BACKUP_ISSUE_TEXT, buildBackup, downloadName, parseBackupManifest, readBackup, serializeBackupManifest, type BackupIssue } from "./backup.ts";

const FIX = path.resolve(import.meta.dirname, "../../tests/fixtures/archives");
const dec = new TextDecoder();

describe("building a backup", () => {
  it("contains the manifest, the canonical project and exactly the referenced images", async () => {
    const s = await sample();
    const b = await buildBackup(s);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const m = b.backup.manifest;
    expect(m.format).toBe("openweb-studio-project");
    expect(m.formatVersion).toBe(1);
    expect(m.projectSchema).toBe("openweb-project/1");
    expect(m.website.name).toBe("Synthetic Bakery");
    expect(m.files.map((f) => f.path)).toEqual([...m.files.map((f) => f.path)].sort());
    expect(m.files.filter((f) => f.path.startsWith("assets/"))).toHaveLength(2);
    expect(m.files.find((f) => f.path === "project.json")?.bytes).toBe(new TextEncoder().encode(serializeProject(s.project)).length);
  });

  it("is byte-identical for the same content (deterministic ZIP, no timestamps)", async () => {
    const a = await buildBackup(await sample());
    const b = await buildBackup(await sample());
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(Buffer.from(a.backup.bytes).equals(Buffer.from(b.backup.bytes))).toBe(true);
  });

  it("matches the committed sample fixture byte for byte (stable across runs and machines)", async () => {
    const b = await buildBackup(await sample());
    const committed = readFileSync(path.join(FIX, "valid/synthetic-bakery.openweb"));
    expect(b.ok && Buffer.from(b.backup.bytes).equals(committed)).toBe(true);
  });

  it("contains no credentials, salts, hashes, ids, timestamps or local paths", async () => {
    const b = await buildBackup(await sample());
    if (!b.ok) throw new Error(b.issue);
    const text = dec.decode(b.backup.bytes.filter((x) => x >= 0x20 && x < 0x7f));
    for (const bad of [/uhC[AE]k/, /uhCkk/, /salt/i, /secret/i, /token/i, /site_?id/i, /op_?id/i, /\/home\//, /\/mnt\//, /\.dev\//, /lair/i, /20\d\d-\d\d-\d\d/]) expect(text).not.toMatch(bad);
    const keys = Object.keys(JSON.parse(dec.decode(serializeBackupManifest(b.backup.manifest))) as object);
    expect(keys).toEqual(["format", "formatVersion", "projectSchema", "editor", "website", "files"]);
  });

  it("refuses missing, unused, mismatched or invalid images before anything is written", async () => {
    const s = await sample();
    const missing = await buildBackup({ ...s, assets: s.assets.slice(0, 1) });
    expect(!missing.ok && missing.issue).toBe("IMAGE_MISSING");
    const wrongBytes = await buildBackup({ ...s, assets: [s.assets[0]!, { ...s.assets[1]!, data: s.assets[0]!.data }] });
    expect(!wrongBytes.ok && wrongBytes.issue).toBe("IMAGE_INVALID");
    const unused = await buildBackup({ ...s, assets: [...s.assets, { ...s.assets[0]!, sha256: "f".repeat(64) }] });
    expect(!unused.ok && unused.issue).toBe("IMAGE_UNUSED");
    const badName = await buildBackup({ ...s, name: " " });
    expect(!badName.ok && badName.issue).toBe("NAME_INVALID");
  });
});

describe("reading a backup", () => {
  it("round-trips name, project and image bytes", async () => {
    const s = await sample();
    const b = await buildBackup(s);
    if (!b.ok) throw new Error(b.issue);
    const r = await readBackup(b.backup.bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.content.name).toBe(s.name);
    expect(serializeProject(r.content.project)).toBe(serializeProject(s.project));
    for (const a of s.assets) expect(Buffer.from(r.content.assets.find((x) => x.sha256 === a.sha256)!.data).equals(Buffer.from(a.data))).toBe(true);
    expect(r.content.assets.map((a) => [a.width, a.height])).toEqual([
      [320, 200],
      [320, 200],
    ]);
  });

  it("reads the committed valid fixture", async () => {
    const r = await readBackup(new Uint8Array(readFileSync(path.join(FIX, "valid/synthetic-bakery.openweb"))));
    expect(r.ok).toBe(true);
  });

  it("recognises website files chosen by mistake and refuses them with a plain explanation", async () => {
    const { generateStaticSite } = await import("../export/static-site.ts");
    const { writeZip } = await import("../../../shared/zip.ts");
    const s = await sample();
    const site = await generateStaticSite({ name: s.name, lang: "en", project: s.project, images: s.assets });
    if (!site.ok) throw new Error(site.issue);
    const r = await readBackup(writeZip([...site.site.files].map(([path, data]) => ({ path, data }))));
    expect(!r.ok && r.issue).toBe("WEBSITE_FILES_NOT_PROJECT");
  });

  it("refuses an oversized file before parsing it", async () => {
    const r = await readBackup(new Uint8Array(BACKUP_LIMITS.maxArchiveBytes + 1));
    expect(!r.ok && r.issue).toBe("ARCHIVE_TOO_LARGE");
  });

  it("accepts a DEFLATE-compressed backup written by another tool", async () => {
    const { craftZip } = await import("../../tests/fixtures/archives/craft.ts");
    const b = await buildBackup(await sample());
    if (!b.ok) throw new Error(b.issue);
    const { readZipDirectory, extractZipEntry } = await import("../../../shared/zip.ts");
    const d = readZipDirectory(b.backup.bytes, { maxArchiveBytes: 1 << 26, maxEntries: 10, maxEntryBytes: 1 << 21, maxTotalBytes: 1 << 26, maxRatio: 1e4 });
    if (!d.ok) throw new Error(d.issue);
    const entries = [];
    for (const e of d.entries) {
      const x = await extractZipEntry(b.backup.bytes, e, 1 << 21);
      if (!x.ok) throw new Error(x.issue);
      entries.push({ name: e.path, data: x.data, method: 8 as const });
    }
    // Directory entry too, as many tools add one.
    const r = await readBackup(craftZip([{ name: "assets/", data: "" }, ...entries]));
    expect(r.ok).toBe(true);
  });
});

describe("hostile archives (committed fixtures, regenerated by generate.ts)", () => {
  const expected = JSON.parse(readFileSync(path.join(FIX, "malicious/expected.json"), "utf8")) as Record<string, BackupIssue>;
  const files = readdirSync(path.join(FIX, "malicious")).filter((f) => f.endsWith(".openweb"));

  it("covers every fixture file, and the existing malicious project fixtures", () => {
    expect(files.sort()).toEqual(Object.keys(expected).sort());
    expect(files.filter((f) => f.startsWith("project-") && f !== "project-not-json.openweb").length).toBeGreaterThanOrEqual(30);
  });

  it.each(Object.entries(expected))("%s is refused with %s", async (file, issue) => {
    const r = await readBackup(new Uint8Array(readFileSync(path.join(FIX, "malicious", file))));
    expect(r.ok ? "ACCEPTED" : r.issue).toBe(issue);
    expect(BACKUP_ISSUE_TEXT[issue]).toMatch(/^[A-Z]/);
  });

  it("the committed fixtures are exactly what the generator produces", async () => {
    for (const c of await maliciousCases()) {
      expect(Buffer.from(c.bytes).equals(readFileSync(path.join(FIX, "malicious", c.file))), c.file).toBe(true);
      expect(expected[c.file]).toBe(c.issue);
    }
  });

  it("manifest JSON with __proto__ cannot pollute prototypes", async () => {
    const r = parseBackupManifest(new TextEncoder().encode('{"__proto__":{"polluted":1},"format":"openweb-studio-project"}'));
    expect(r.ok).toBe(false);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});

describe("download names", () => {
  it.each([
    ["Synthetic Bakery", "synthetic-bakery.openweb"],
    ["../../etc/passwd", "etc-passwd.openweb"],
    ["Café Ü", "cafe-u.openweb"],
    ["日本語", "website.openweb"],
  ])("%j -> %s", (name, out) => expect(downloadName(name, ".openweb")).toBe(out));
});
