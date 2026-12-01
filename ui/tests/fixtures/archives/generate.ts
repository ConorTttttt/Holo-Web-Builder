/**
 * Regenerates the committed M4 fixtures (deterministic; synthetic data only):
 *   archives/valid/synthetic-bakery.openweb        a valid editable backup
 *   archives/malicious/*.openweb + expected.json   hostile archives and the issue each must produce
 *   exports/synthetic-bakery/                      the static website generated from the same project
 *
 * Usage (inside the dev shell): node ui/tests/fixtures/archives/generate.ts
 * The Vitest suite checks that the committed files still match this generator.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assetPath, buildBackup, serializeBackupManifest, sha256Hex, type BackupIssue, type BackupManifest } from "../../../src/portable/backup.ts";
import { generateStaticSite } from "../../../src/export/static-site.ts";
import { serializeProject } from "../../../src/project/validate.ts";
import { craftZip, type CraftEntry } from "./craft.ts";
import { readImage, sample } from "./sample.ts";

const HERE = import.meta.dirname;
const enc = new TextEncoder();

export interface MaliciousCase {
  file: string;
  issue: BackupIssue;
  bytes: Uint8Array;
}

/** A valid archive's parts, so each hostile case changes exactly one thing. */
async function parts(): Promise<{ manifest: BackupManifest; project: string; assets: Array<{ path: string; data: Uint8Array; sha: string; mime: string }> }> {
  const s = await sample();
  const b = await buildBackup(s);
  if (!b.ok) throw new Error("sample backup failed");
  return {
    manifest: b.backup.manifest,
    project: serializeProject(s.project),
    assets: s.assets.map((a) => ({ path: assetPath(a.sha256, a.mime), data: a.data, sha: a.sha256, mime: a.mime })),
  };
}

const m = (x: BackupManifest): Uint8Array => serializeBackupManifest(x);

export async function maliciousCases(): Promise<MaliciousCase[]> {
  const p = await parts();
  const files = (): CraftEntry[] => [{ name: "manifest.json", data: m(p.manifest) }, { name: "project.json", data: p.project }, ...p.assets.map((a) => ({ name: a.path, data: a.data }))];
  const withManifest = async (patch: (x: BackupManifest) => BackupManifest, project = p.project, extra: CraftEntry[] = [], assets = p.assets): Promise<Uint8Array> =>
    craftZip([{ name: "manifest.json", data: m(patch(structuredClone(p.manifest))) }, { name: "project.json", data: project }, ...assets.map((a) => ({ name: a.path, data: a.data })), ...extra]);
  /** A manifest that is consistent with a replaced project.json (so only the project is wrong). */
  const projectCase = async (project: string): Promise<Uint8Array> => {
    const data = enc.encode(project);
    const sha = await sha256Hex(data);
    return withManifest((x) => ({ ...x, files: x.files.map((f) => (f.path === "project.json" ? { ...f, bytes: data.length, sha256: sha } : f)) }), project);
  };
  /** Replace image `i` with other bytes, keeping manifest and project consistent with the replacement. */
  const swapImage = async (i: number, data: Uint8Array, sha: string, ext: string): Promise<Uint8Array> => {
    const old = p.assets[i]!;
    const pd = enc.encode(p.project.replace(old.sha, sha));
    const pdSha = await sha256Hex(pd);
    const man = structuredClone(p.manifest);
    man.files = man.files.filter((f) => f.path !== old.path).map((f) => (f.path === "project.json" ? { ...f, bytes: pd.length, sha256: pdSha } : f));
    man.files.push({ path: `assets/${sha}.${ext}`, mediaType: ext === "jpg" ? "image/jpeg" : `image/${ext}`, bytes: data.length, sha256: sha });
    const others = p.assets.filter((_, j) => j !== i).map((a) => ({ name: a.path, data: a.data }));
    return craftZip([{ name: "manifest.json", data: m(man) }, { name: "project.json", data: pd }, ...others, { name: `assets/${sha}.${ext}`, data }]);
  };
  const svg = enc.encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');
  const svgSha = await sha256Hex(svg);
  const polyglot = readImage("polyglot-png-html.png");
  const polySha = await sha256Hex(polyglot);
  const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, ...new Array(120).fill(0)]);
  const elfSha = await sha256Hex(elf);
  const shell = enc.encode("#!/bin/sh\nrm -rf ~\n");
  const shellSha = await sha256Hex(shell);
  const innerZip = craftZip([{ name: "evil.sh", data: "#!/bin/sh\necho owned\n" }]);
  const innerSha = await sha256Hex(innerZip);
  const big = new Uint8Array(4 * 1024 * 1024); // inflates far beyond its declared size
  const cases: Array<[string, BackupIssue, Uint8Array | Promise<Uint8Array>]> = [
    ["not-a-zip-png.openweb", "NOT_AN_ARCHIVE", readImage("landscape.png")],
    ["empty-file.openweb", "NOT_AN_ARCHIVE", new Uint8Array(0)],
    ["truncated.openweb", "NOT_AN_ARCHIVE", craftZip(files(), { truncate: 600 })],
    ["path-traversal.openweb", "UNSAFE_PATH", craftZip([...files(), { name: "../../evil.png", data: "x" }])],
    ["absolute-path.openweb", "UNSAFE_PATH", craftZip([...files(), { name: "/etc/cron.d/evil", data: "x" }])],
    ["backslash-path.openweb", "UNSAFE_PATH", craftZip([...files(), { name: "assets\\..\\evil.png", data: "x" }])],
    ["drive-letter-path.openweb", "UNSAFE_PATH", craftZip([...files(), { name: "C:/evil.png", data: "x" }])],
    ["symlink-entry.openweb", "UNSAFE_PATH", craftZip([...files(), { name: "assets/link", data: "/etc/passwd", mode: 0o120777 }])],
    ["duplicate-path.openweb", "DUPLICATE_FILE", craftZip([...files(), { name: "project.json", data: p.project }])],
    ["case-duplicate-path.openweb", "DUPLICATE_FILE", craftZip([...files(), { name: "Project.json", data: p.project }])],
    ["unexpected-script-file.openweb", "UNEXPECTED_FILE", craftZip([...files(), { name: "index.js", data: "alert(1)" }])],
    ["unexpected-macos-metadata.openweb", "UNEXPECTED_FILE", craftZip([...files(), { name: "__MACOSX/._project.json", data: "x" }])],
    ["nested-zip-file.openweb", "UNEXPECTED_FILE", craftZip([...files(), { name: "inner.zip", data: innerZip }])],
    // Manifest and project are consistent with the disguised "image", so only the content check can catch it.
    ["nested-zip-as-image.openweb", "IMAGE_INVALID", swapImage(1, innerZip, innerSha, "png")],
    ["svg-file.openweb", "UNEXPECTED_FILE", craftZip([...files(), { name: `assets/${svgSha}.svg`, data: svg }])],
    ["too-many-entries.openweb", "TOO_MANY_FILES", craftZip([...files(), ...Array.from({ length: 260 }, (_, i) => ({ name: `assets/x${i}`, data: "" }))])],
    ["deflate-bomb-lying-size.openweb", "EXPANDS_TOO_MUCH", craftZip([files()[0]!, { name: "project.json", data: big, method: 8, declaredSize: p.manifest.files.find((f) => f.path === "project.json")!.bytes }, ...files().slice(2)])],
    ["declared-size-too-large.openweb", "EXPANDS_TOO_MUCH", craftZip([files()[0]!, { name: "project.json", data: p.project, declaredSize: 50 * 1024 * 1024, centralOnly: false }, ...files().slice(2)])],
    ["crc-mismatch.openweb", "CORRUPT_ARCHIVE", craftZip([files()[0]!, { name: "project.json", data: p.project, declaredCrc: 0x12345678 }, ...files().slice(2)])],
    ["overlapping-entries.openweb", "CORRUPT_ARCHIVE", craftZip([...files(), { name: "assets/zz", data: "x", localOf: 1 }])],
    ["prepended-data.openweb", "CORRUPT_ARCHIVE", craftZip(files(), { prefix: enc.encode("MZ junk before the archive") })],
    ["encrypted-flag.openweb", "UNSUPPORTED_ARCHIVE", craftZip([files()[0]!, { name: "project.json", data: p.project, flags: 0x0801 }, ...files().slice(2)])],
    ["zip64-marker.openweb", "UNSUPPORTED_ARCHIVE", craftZip(files(), { zip64Locator: true })],
    ["unsupported-method.openweb", "UNSUPPORTED_ARCHIVE", (() => {
      const z = craftZip(files());
      // Patch every method field (local + central) of project.json to 12 (bzip2).
      const v = new DataView(z.buffer);
      for (let i = 0; i + 4 <= z.length; i++) {
        const sig = v.getUint32(i, true);
        if (sig === 0x04034b50 && new TextDecoder().decode(z.subarray(i + 30, i + 30 + 12)) === "project.json") v.setUint16(i + 8, 12, true);
        if (sig === 0x02014b50 && new TextDecoder().decode(z.subarray(i + 46, i + 46 + 12)) === "project.json") v.setUint16(i + 10, 12, true);
      }
      return z;
    })()],
    ["missing-manifest.openweb", "MANIFEST_INVALID", craftZip(files().slice(1))],
    ["malformed-manifest-json.openweb", "MANIFEST_INVALID", craftZip([{ name: "manifest.json", data: '{"format":"openweb-studio-project",' }, ...files().slice(1)])],
    ["manifest-prototype-pollution.openweb", "MANIFEST_INVALID", craftZip([{ name: "manifest.json", data: new TextDecoder().decode(m(p.manifest)).replace('{"format"', '{"__proto__":{"polluted":true},"format"') }, ...files().slice(1)])],
    ["manifest-extra-field.openweb", "MANIFEST_INVALID", craftZip([{ name: "manifest.json", data: new TextDecoder().decode(m(p.manifest)).replace('{"format"', '{"agentKey":"uhCAk-synthetic","format"') }, ...files().slice(1)])],
    ["wrong-format.openweb", "WRONG_FORMAT", withManifest((x) => ({ ...x, format: "something-else" as BackupManifest["format"] }))],
    ["newer-format-version.openweb", "NEWER_FORMAT", withManifest((x) => ({ ...x, formatVersion: 2 }))],
    ["unsupported-project-schema.openweb", "UNSUPPORTED_PROJECT_SCHEMA", withManifest((x) => ({ ...x, projectSchema: "openweb-project/9" }))],
    ["name-with-bidi-override.openweb", "NAME_INVALID", withManifest((x) => ({ ...x, website: { name: "Bakery" + String.fromCodePoint(0x202e) + "gpj.exe" } }))],
    ["media-type-mismatch.openweb", "MANIFEST_INVALID", withManifest((x) => ({ ...x, files: x.files.map((f) => (f.path.endsWith(".png") ? { ...f, mediaType: "image/gif" } : f)) }))],
    ["checksum-mismatch.openweb", "CHECKSUM_MISMATCH", withManifest((x) => ({ ...x, files: x.files.map((f) => (f.path === "project.json" ? { ...f, sha256: "0".repeat(64) } : f)) }))],
    ["size-mismatch.openweb", "SIZE_MISMATCH", withManifest((x) => ({ ...x, files: x.files.map((f) => (f.path === "project.json" ? { ...f, bytes: f.bytes + 1 } : f)) }))],
    ["listed-file-missing.openweb", "MISSING_FILE", withManifest((x) => x, p.project, [], p.assets.slice(0, 1))],
    ["unlisted-file.openweb", "UNLISTED_FILE", withManifest((x) => ({ ...x, files: x.files.filter((f) => !f.path.endsWith(".jpg")) }))],
    ["polyglot-png-html.openweb", "IMAGE_INVALID", swapImage(0, polyglot, polySha, "png")],
    // Executable content where an image is expected (consistent manifest, checksum and reference).
    ["elf-executable-as-image.openweb", "IMAGE_INVALID", swapImage(0, elf, elfSha, "png")],
    ["shell-script-as-image.openweb", "IMAGE_INVALID", swapImage(1, shell, shellSha, "jpg")],
    ["executable-entry.openweb", "UNEXPECTED_FILE", craftZip([...files(), { name: "assets/run.sh", data: shell, mode: 0o100755 }])],
    ["html-file.openweb", "UNEXPECTED_FILE", craftZip([...files(), { name: "index.html", data: "<script>alert(1)</script>" }])],
    ["image-referenced-but-missing.openweb", "IMAGE_MISSING", (async () => {
      const man = structuredClone(p.manifest);
      man.files = man.files.filter((f) => f.path !== p.assets[1]!.path);
      return craftZip([{ name: "manifest.json", data: m(man) }, { name: "project.json", data: p.project }, { name: p.assets[0]!.path, data: p.assets[0]!.data }]);
    })()],
    ["unused-image.openweb", "IMAGE_UNUSED", (async () => {
      const extra = readImage("landscape.webp");
      const sha = await sha256Hex(extra);
      const man = structuredClone(p.manifest);
      man.files.push({ path: `assets/${sha}.webp`, mediaType: "image/webp", bytes: extra.length, sha256: sha });
      return craftZip([...files(), { name: `assets/${sha}.webp`, data: extra }].map((e, i) => (i === 0 ? { name: "manifest.json", data: m(man) } : e)));
    })()],
    ["project-not-json.openweb", "PROJECT_INVALID", projectCase("<html><script>alert(1)</script></html>")],
  ];
  // Every existing malicious project fixture (ADR 0008) must also be refused inside an otherwise valid archive.
  const dir = path.resolve(HERE, "../projects/malicious");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json") && x !== "expected.json").sort()) {
    cases.push([`project-${f.replace(/\.json$/, "")}.openweb`, "PROJECT_INVALID", projectCase(readFileSync(path.join(dir, f), "utf8"))]);
  }
  const out: MaliciousCase[] = [];
  for (const [file, issue, bytes] of cases) out.push({ file, issue, bytes: await bytes });
  return out;
}

async function main(): Promise<void> {
  const s = await sample();
  const b = await buildBackup(s);
  if (!b.ok) throw new Error("sample backup failed: " + b.issue);
  mkdirSync(path.join(HERE, "valid"), { recursive: true });
  writeFileSync(path.join(HERE, "valid", "synthetic-bakery.openweb"), b.backup.bytes);

  const mal = path.join(HERE, "malicious");
  rmSync(mal, { recursive: true, force: true });
  mkdirSync(mal, { recursive: true });
  const expected: Record<string, BackupIssue> = {};
  for (const c of await maliciousCases()) {
    writeFileSync(path.join(mal, c.file), c.bytes);
    expected[c.file] = c.issue;
  }
  writeFileSync(path.join(mal, "expected.json"), JSON.stringify(expected, null, 1) + "\n");

  const site = await generateStaticSite({ name: s.name, lang: "en", project: s.project, images: s.assets });
  if (!site.ok) throw new Error("static export failed: " + site.issue);
  const outDir = path.resolve(HERE, "../exports/synthetic-bakery");
  rmSync(outDir, { recursive: true, force: true });
  for (const [p, data] of site.site.files) {
    mkdirSync(path.dirname(path.join(outDir, p)), { recursive: true });
    writeFileSync(path.join(outDir, p), data);
  }
  writeFileSync(path.resolve(HERE, "../exports/synthetic-bakery.manifest-digest.txt"), site.site.manifestDigest + "\n");
  console.log(`valid backup ${b.backup.bytes.length} B; ${Object.keys(expected).length} hostile archives; static site ${site.site.totalBytes} B, manifest digest ${site.site.manifestDigest}`);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) await main();
