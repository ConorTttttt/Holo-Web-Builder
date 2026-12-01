/**
 * Editable project backup format "openweb-studio-project" v1 (Milestone 4).
 * Specification: docs/formats/project-backup.md. ADR 0012.
 *
 * A backup is a ZIP archive (extension .openweb) holding ONE saved revision of
 * ONE website:
 *   manifest.json   format, versions, website name, and every other file with
 *                   its media type, size and SHA-256 (sorted by path)
 *   project.json    the validated openweb-project/1 document (canonical form)
 *   assets/<sha256>.<ext>   each image the project references, exactly once
 *
 * It is independent of Holochain: no action hashes, agent keys, salts, site
 * ids, timestamps, capability secrets or database content. Importing creates a
 * NEW website owned by the importing agent.
 *
 * Every byte of an imported archive is untrusted. `readBackup` checks the ZIP
 * structure, then the manifest, then each file's size and checksum, then the
 * project with the ADR 0008 validator and each image with the shared sniffer,
 * and finally that the images are exactly the ones the project references.
 * Shared by the browser and Node tests (erasable syntax, `.ts` imports).
 */
import { DIGEST_HEX, sniffImage, type AllowedImageMime } from "../../../shared/image-sniff.ts";
import { extractZipEntry, readZipDirectory, writeZip, type ZipIssue } from "../../../shared/zip.ts";
import { LIMITS, PROJECT_SCHEMA } from "../project/schema.ts";
import { parseProjectJson, serializeProject, validateProject, type ValidatedProject, type ValidationIssue } from "../project/validate.ts";
import { checkPlainText } from "../project/values.ts";

export const BACKUP_FORMAT = "openweb-studio-project" as const;
export const BACKUP_FORMAT_VERSION = 1 as const;
export const BACKUP_EXTENSION = ".openweb" as const;
/** Informational: the editor engine the project data was written for. */
export const BACKUP_EDITOR = "grapesjs/0.23.9" as const;

const MiB = 1024 * 1024;
/** Prototype limits for backups (separate from the 5 MiB static-website limit). */
export const BACKUP_LIMITS = {
  /** Size of the .openweb file itself (compressed). */
  maxArchiveBytes: 33 * MiB,
  /** Sum of all decompressed files. */
  maxTotalBytes: 32 * MiB,
  /** manifest + project + assets, plus an optional "assets/" directory entry. */
  maxEntries: 204,
  maxManifestBytes: 64 * 1024,
  maxProjectBytes: LIMITS.maxProjectBytes,
  maxAssetBytes: MiB,
  /** Same as the per-revision limit enforced by the integrity zome. */
  maxAssets: 200,
  /** DEFLATE ratio cap; absolute caps above do the real work. */
  maxRatio: 1100,
} as const;

const EXT: Readonly<Record<AllowedImageMime, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const MIME_BY_EXT: Readonly<Record<string, AllowedImageMime>> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const ASSET_PATH = /^assets\/([0-9a-f]{64})\.(png|jpg|webp|gif)$/;

export const assetPath = (sha256: string, mime: AllowedImageMime): string => `assets/${sha256}.${EXT[mime]}`;

export interface BackupAsset {
  sha256: string;
  mime: AllowedImageMime;
  data: Uint8Array;
  width: number;
  height: number;
}

export interface BackupContent {
  name: string;
  project: ValidatedProject;
  assets: BackupAsset[];
}

export interface ManifestFile {
  path: string;
  mediaType: string;
  bytes: number;
  sha256: string;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  projectSchema: string;
  editor: string;
  website: { name: string };
  files: ManifestFile[];
}

// ---- errors (plain language; the only text shown to people) -------------------

export type BackupIssue =
  | "NOT_AN_ARCHIVE"
  | "WEBSITE_FILES_NOT_PROJECT"
  | "ARCHIVE_TOO_LARGE"
  | "TOO_MANY_FILES"
  | "UNSUPPORTED_ARCHIVE"
  | "UNSAFE_PATH"
  | "DUPLICATE_FILE"
  | "UNEXPECTED_FILE"
  | "CORRUPT_ARCHIVE"
  | "EXPANDS_TOO_MUCH"
  | "MANIFEST_INVALID"
  | "WRONG_FORMAT"
  | "NEWER_FORMAT"
  | "UNSUPPORTED_PROJECT_SCHEMA"
  | "MISSING_FILE"
  | "UNLISTED_FILE"
  | "SIZE_MISMATCH"
  | "CHECKSUM_MISMATCH"
  | "PROJECT_INVALID"
  | "NAME_INVALID"
  | "IMAGE_INVALID"
  | "IMAGE_MISSING"
  | "IMAGE_UNUSED"
  | "TOO_MANY_IMAGES"
  | "BACKUP_TOO_LARGE";

export const BACKUP_ISSUE_TEXT: Readonly<Record<BackupIssue, string>> = {
  NOT_AN_ARCHIVE: "This file is not an OpenWeb Studio project backup.",
  WEBSITE_FILES_NOT_PROJECT: "These are exported website files, which cannot be imported for editing. Choose an editable project file (.openweb) instead.",
  ARCHIVE_TOO_LARGE: `This file is larger than the ${BACKUP_LIMITS.maxArchiveBytes / MiB} MiB limit for project backups.`,
  TOO_MANY_FILES: "This file contains more files than a project backup can have.",
  UNSUPPORTED_ARCHIVE: "This file uses a ZIP feature that OpenWeb Studio does not accept (for example encryption, multiple parts or an unusual compression method).",
  UNSAFE_PATH: "This file contains a file name that is not allowed (for example one that points outside the archive, or a link).",
  DUPLICATE_FILE: "This file contains the same file name twice.",
  UNEXPECTED_FILE: "This file contains files that are not part of an OpenWeb Studio project.",
  CORRUPT_ARCHIVE: "This file is damaged or incomplete.",
  EXPANDS_TOO_MUCH: "This file expands to more data than a project backup is allowed to contain.",
  MANIFEST_INVALID: "The description of the backup (manifest.json) is missing or not in the expected format.",
  WRONG_FORMAT: "This file is not an OpenWeb Studio project backup.",
  NEWER_FORMAT: "This backup was made by a newer version of OpenWeb Studio and cannot be read by this version.",
  UNSUPPORTED_PROJECT_SCHEMA: "This backup uses a project format that this version of OpenWeb Studio does not support.",
  MISSING_FILE: "A file listed in the backup is missing.",
  UNLISTED_FILE: "The backup contains a file that is not listed in its description.",
  SIZE_MISMATCH: "A file in the backup does not have the size recorded for it.",
  CHECKSUM_MISMATCH: "A file in the backup does not match its recorded checksum. It may have been changed or damaged.",
  PROJECT_INVALID: "The website in this backup contains content that OpenWeb Studio does not allow.",
  NAME_INVALID: "The website name in this backup is not valid.",
  IMAGE_INVALID: "An image in the backup is not a valid PNG, JPEG, WebP or GIF image within the size limits.",
  IMAGE_MISSING: "The website uses an image that is not included in the backup.",
  IMAGE_UNUSED: "The backup contains an image that the website does not use.",
  TOO_MANY_IMAGES: `A project backup can contain at most ${BACKUP_LIMITS.maxAssets} images.`,
  BACKUP_TOO_LARGE: `This website and its images are larger than the ${BACKUP_LIMITS.maxTotalBytes / MiB} MiB limit for project backups.`,
};

export type BackupFailure = { ok: false; issue: BackupIssue; detail?: string; projectIssues?: ValidationIssue[] };
const bad = (issue: BackupIssue, detail?: string): BackupFailure => (detail === undefined ? { ok: false, issue } : { ok: false, issue, detail });

const ZIP_TO_BACKUP: Readonly<Record<ZipIssue, BackupIssue>> = {
  NOT_ZIP: "NOT_AN_ARCHIVE",
  TOO_LARGE: "ARCHIVE_TOO_LARGE",
  TOO_MANY_ENTRIES: "TOO_MANY_FILES",
  UNSUPPORTED: "UNSUPPORTED_ARCHIVE",
  UNSAFE_PATH: "UNSAFE_PATH",
  DUPLICATE_PATH: "DUPLICATE_FILE",
  SYMLINK: "UNSAFE_PATH",
  CORRUPT: "CORRUPT_ARCHIVE",
  DECOMPRESSION_LIMIT: "EXPANDS_TOO_MUCH",
};

// ---- helpers -----------------------------------------------------------------

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return s;
}

/** Byte-wise (code unit) order; all our paths are ASCII. */
export const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

const validName = (n: string): boolean => n.trim() === n && n !== "" && [...n].length <= LIMITS.maxNameLength && checkPlainText(n, 4 * LIMITS.maxNameLength);

/**
 * Canonical manifest bytes: UTF-8 JSON, no whitespace, keys in the fixed order
 * of this function, files sorted by path. Deterministic for equal content.
 */
export function serializeBackupManifest(m: BackupManifest): Uint8Array {
  const canonical = {
    format: m.format,
    formatVersion: m.formatVersion,
    projectSchema: m.projectSchema,
    editor: m.editor,
    website: { name: m.website.name },
    files: [...m.files].sort(byPath).map((f) => ({ path: f.path, mediaType: f.mediaType, bytes: f.bytes, sha256: f.sha256 })),
  };
  return new TextEncoder().encode(JSON.stringify(canonical));
}

// ---- export --------------------------------------------------------------------

export interface BuiltBackup {
  bytes: Uint8Array;
  manifest: BackupManifest;
  /** Sum of the files inside (manifest included), before ZIP framing. */
  contentBytes: number;
}

/**
 * Build a backup of one saved revision. Re-validates everything first: the
 * project, the name, and that the images are exactly the referenced ones,
 * each a valid image whose bytes hash to its digest.
 */
export async function buildBackup(content: BackupContent): Promise<{ ok: true; backup: BuiltBackup } | BackupFailure> {
  if (!validName(content.name)) return bad("NAME_INVALID");
  const v = validateProject(content.project.data);
  if (!v.ok) return { ...bad("PROJECT_INVALID"), projectIssues: v.issues };
  const refs = v.assetRefs;
  if (content.assets.length > BACKUP_LIMITS.maxAssets) return bad("TOO_MANY_IMAGES");
  const byDigest = new Map<string, BackupAsset>();
  for (const a of content.assets) {
    if (!DIGEST_HEX.test(a.sha256) || byDigest.has(a.sha256)) return bad("IMAGE_INVALID");
    byDigest.set(a.sha256, a);
  }
  for (const r of refs) if (!byDigest.has(r)) return bad("IMAGE_MISSING", r);
  for (const d of byDigest.keys()) if (!refs.includes(d)) return bad("IMAGE_UNUSED", d);

  const projectBytes = new TextEncoder().encode(serializeProject(v.project));
  const files: Array<{ path: string; data: Uint8Array; mediaType: string }> = [{ path: "project.json", data: projectBytes, mediaType: "application/json" }];
  for (const a of byDigest.values()) {
    const s = sniffImage(a.data);
    if (!s.ok || s.info.mime !== a.mime || (await sha256Hex(a.data)) !== a.sha256) return bad("IMAGE_INVALID", a.sha256);
    files.push({ path: assetPath(a.sha256, a.mime), data: a.data, mediaType: a.mime });
  }
  files.sort(byPath);
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    projectSchema: PROJECT_SCHEMA,
    editor: BACKUP_EDITOR,
    website: { name: content.name },
    files: await Promise.all(files.map(async (f) => ({ path: f.path, mediaType: f.mediaType, bytes: f.data.length, sha256: await sha256Hex(f.data) }))),
  };
  const manifestBytes = serializeBackupManifest(manifest);
  const contentBytes = manifestBytes.length + files.reduce((n, f) => n + f.data.length, 0);
  if (contentBytes > BACKUP_LIMITS.maxTotalBytes || manifestBytes.length > BACKUP_LIMITS.maxManifestBytes) return bad("BACKUP_TOO_LARGE");
  // manifest.json first, then the files in path order.
  const bytes = writeZip([{ path: "manifest.json", data: manifestBytes }, ...files.map((f) => ({ path: f.path, data: f.data }))]);
  if (bytes.length > BACKUP_LIMITS.maxArchiveBytes) return bad("BACKUP_TOO_LARGE");
  // Self-check: the archive must read back to exactly this content.
  const back = await readBackup(bytes);
  if (!back.ok) return back;
  if (serializeProject(back.content.project) !== serializeProject(v.project) || back.content.assets.length !== byDigest.size) return bad("CORRUPT_ARCHIVE");
  return { ok: true, backup: { bytes, manifest, contentBytes } };
}

// ---- import --------------------------------------------------------------------

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** A JSON object with exactly the given keys (no prototype tricks, no extras). */
function exactObject(v: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const proto = Object.getPrototypeOf(v) as unknown;
  if (proto !== Object.prototype && proto !== null) return null;
  const own = Object.keys(v);
  if (own.length !== keys.length || own.some((k) => FORBIDDEN_KEYS.has(k) || !keys.includes(k))) return null;
  for (const k of own) {
    const d = Object.getOwnPropertyDescriptor(v, k);
    if (d === undefined || !("value" in d)) return null;
  }
  return v as Record<string, unknown>;
}

type ManifestResult = { ok: true; manifest: BackupManifest } | BackupFailure;

/** Check the manifest's shape and versions. Returns a rebuilt (clean) object. */
export function parseBackupManifest(bytes: Uint8Array): ManifestResult {
  if (bytes.length > BACKUP_LIMITS.maxManifestBytes) return bad("MANIFEST_INVALID");
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return bad("MANIFEST_INVALID");
  }
  // The format identifier is checked first, so unrelated JSON gets a clear message.
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return bad("MANIFEST_INVALID");
  const p = parsed as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(p, "format") && p["format"] !== BACKUP_FORMAT) return bad("WRONG_FORMAT");
  if (typeof p["formatVersion"] === "number" && Number.isInteger(p["formatVersion"]) && p["formatVersion"] > BACKUP_FORMAT_VERSION) return bad("NEWER_FORMAT");
  const o = exactObject(parsed, ["format", "formatVersion", "projectSchema", "editor", "website", "files"]);
  if (o === null) return bad("MANIFEST_INVALID");
  if (o["formatVersion"] !== BACKUP_FORMAT_VERSION) return bad("MANIFEST_INVALID");
  if (o["projectSchema"] !== PROJECT_SCHEMA) return bad("UNSUPPORTED_PROJECT_SCHEMA");
  const editor = o["editor"];
  if (typeof editor !== "string" || !/^[a-z0-9][a-z0-9.+/-]{0,39}$/.test(editor)) return bad("MANIFEST_INVALID");
  const website = exactObject(o["website"], ["name"]);
  const name = website?.["name"];
  if (typeof name !== "string") return bad("MANIFEST_INVALID");
  if (!validName(name)) return bad("NAME_INVALID");
  const rawFiles = o["files"];
  if (!Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.length > BACKUP_LIMITS.maxAssets + 1) return bad("MANIFEST_INVALID");
  const files: ManifestFile[] = [];
  const paths = new Set<string>();
  for (const f of rawFiles) {
    const e = exactObject(f, ["path", "mediaType", "bytes", "sha256"]);
    if (e === null) return bad("MANIFEST_INVALID");
    const { path, mediaType, bytes: size, sha256 } = e;
    if (typeof path !== "string" || typeof mediaType !== "string" || typeof sha256 !== "string" || typeof size !== "number") return bad("MANIFEST_INVALID");
    if (!Number.isSafeInteger(size) || size < 0 || !DIGEST_HEX.test(sha256)) return bad("MANIFEST_INVALID");
    if (paths.has(path)) return bad("DUPLICATE_FILE");
    paths.add(path);
    if (path === "project.json") {
      if (mediaType !== "application/json") return bad("MANIFEST_INVALID");
    } else {
      const m = ASSET_PATH.exec(path);
      if (m === null) return bad("UNEXPECTED_FILE");
      // The file name is the image's digest; the extension matches its media type.
      if (m[1] !== sha256 || MIME_BY_EXT[m[2]!] !== mediaType) return bad("MANIFEST_INVALID");
    }
    files.push({ path, mediaType, bytes: size, sha256 });
  }
  if (!paths.has("project.json")) return bad("MISSING_FILE", "project.json");
  return { ok: true, manifest: { format: BACKUP_FORMAT, formatVersion: BACKUP_FORMAT_VERSION, projectSchema: PROJECT_SCHEMA, editor, website: { name }, files: files.sort(byPath) } };
}

export interface ReadBackup {
  content: BackupContent;
  manifest: BackupManifest;
  stats: { archiveBytes: number; contentBytes: number; files: number };
}

/** Inspect and validate an untrusted backup archive completely, in memory. */
export async function readBackup(bytes: Uint8Array): Promise<{ ok: true } & ReadBackup | BackupFailure> {
  if (bytes.length > BACKUP_LIMITS.maxArchiveBytes) return bad("ARCHIVE_TOO_LARGE");
  const dir = readZipDirectory(bytes, {
    maxArchiveBytes: BACKUP_LIMITS.maxArchiveBytes,
    maxEntries: BACKUP_LIMITS.maxEntries,
    maxEntryBytes: Math.max(BACKUP_LIMITS.maxProjectBytes, BACKUP_LIMITS.maxAssetBytes, BACKUP_LIMITS.maxManifestBytes),
    maxTotalBytes: BACKUP_LIMITS.maxTotalBytes,
    maxRatio: BACKUP_LIMITS.maxRatio,
  });
  if (!dir.ok) return bad(ZIP_TO_BACKUP[dir.issue], dir.path);

  // A website-files export chosen by mistake: say so plainly (still refused).
  const names = new Set(dir.entries.map((e) => e.path));
  if (!names.has("manifest.json") && names.has("openweb-manifest.json")) return bad("WEBSITE_FILES_NOT_PROJECT");
  // Only these names may appear at all; anything else is refused before decompression.
  const files = new Map<string, (typeof dir.entries)[number]>();
  for (const e of dir.entries) {
    if (e.directory) {
      if (e.path !== "assets/") return bad("UNEXPECTED_FILE", e.path);
      continue;
    }
    if (e.path !== "manifest.json" && e.path !== "project.json" && !ASSET_PATH.test(e.path)) return bad("UNEXPECTED_FILE", e.path);
    files.set(e.path, e);
  }
  const me = files.get("manifest.json");
  if (me === undefined) return bad("MANIFEST_INVALID");
  const mx = await extractZipEntry(bytes, me, BACKUP_LIMITS.maxManifestBytes);
  if (!mx.ok) return bad(mx.issue === "DECOMPRESSION_LIMIT" ? "MANIFEST_INVALID" : ZIP_TO_BACKUP[mx.issue]);
  const mr = parseBackupManifest(mx.data);
  if (!mr.ok) return mr;
  const manifest = mr.manifest;

  // The archive must contain exactly the listed files.
  const listed = new Set(manifest.files.map((f) => f.path));
  for (const p of files.keys()) if (p !== "manifest.json" && !listed.has(p)) return bad("UNLISTED_FILE", p);
  for (const f of manifest.files) {
    const e = files.get(f.path);
    if (e === undefined) return bad("MISSING_FILE", f.path);
    if (e.uncompressedSize !== f.bytes) return bad("SIZE_MISMATCH", f.path);
  }

  let contentBytes = mx.data.length;
  let project: ValidatedProject | null = null;
  const assets: BackupAsset[] = [];
  for (const f of manifest.files) {
    const e = files.get(f.path)!;
    const limit = f.path === "project.json" ? BACKUP_LIMITS.maxProjectBytes : BACKUP_LIMITS.maxAssetBytes;
    const x = await extractZipEntry(bytes, e, limit);
    if (!x.ok) return bad(ZIP_TO_BACKUP[x.issue], f.path);
    contentBytes += x.data.length;
    if (contentBytes > BACKUP_LIMITS.maxTotalBytes) return bad("EXPANDS_TOO_MUCH");
    if (x.data.length !== f.bytes) return bad("SIZE_MISMATCH", f.path);
    if ((await sha256Hex(x.data)) !== f.sha256) return bad("CHECKSUM_MISMATCH", f.path);
    if (f.path === "project.json") {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(x.data);
      } catch {
        return bad("PROJECT_INVALID");
      }
      const v = parseProjectJson(text);
      if (!v.ok) return { ...bad("PROJECT_INVALID"), projectIssues: v.issues };
      project = v.project;
    } else {
      const s = sniffImage(x.data);
      if (!s.ok || s.info.mime !== f.mediaType) return bad("IMAGE_INVALID", f.path);
      assets.push({ sha256: f.sha256, mime: s.info.mime, data: x.data, width: s.info.width, height: s.info.height });
    }
  }
  if (project === null) return bad("MISSING_FILE", "project.json");
  if (assets.length > BACKUP_LIMITS.maxAssets) return bad("TOO_MANY_IMAGES");

  // The images must be exactly the ones the project references.
  const refs = validateProject(project.data);
  if (!refs.ok) return bad("PROJECT_INVALID");
  const have = new Set(assets.map((a) => a.sha256));
  for (const r of refs.assetRefs) if (!have.has(r)) return bad("IMAGE_MISSING", r);
  for (const a of assets) if (!refs.assetRefs.includes(a.sha256)) return bad("IMAGE_UNUSED", a.sha256);

  return {
    ok: true,
    content: { name: manifest.website.name, project, assets: assets.sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1)) },
    manifest,
    stats: { archiveBytes: bytes.length, contentBytes, files: manifest.files.length + 1 },
  };
}

/** File name for a download: a safe, readable slug of the website name. */
export function downloadName(name: string, suffix: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug === "" ? "website" : slug}${suffix}`;
}
