import { sniffImage, IMAGE_LIMITS } from "../../../shared/image-sniff.ts";
import { checkZipPath, extractZipEntry, readZipDirectory } from "../../../shared/zip.ts";
import { sha256Hex } from "../portable/backup.ts";
import { IMPORT_LIMITS as limits, ImportLimit, report } from "./model.ts";
import type { ImportFile, Inspection, Resource } from "./model.ts";

export const utf8 = new TextDecoder("utf-8", { fatal: true });
const sourceSuffix = /\.(?:html?|css|md|json|ya?ml|png|jpe?g|gif|webp)$/i;
const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b &&
  ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6));
export const comparePath = (a: ImportFile, b: ImportFile) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

export async function acquire(files: readonly ImportFile[], inspection: Inspection, signal?: AbortSignal): Promise<ImportFile[]> {
  if (files.length > limits.archiveEntries) throw new ImportLimit("entries");
  let total = 0;
  if (files.reduce((sum, file) => sum + file.bytes.length, 0) > limits.expandedBytes) throw new ImportLimit("input bytes");
  const seen = new Set<string>();
  const out: ImportFile[] = [];
  const append = (file: ImportFile) => {
    const key = file.path.toLowerCase();
    if (seen.has(key)) throw new ImportLimit("duplicate source path");
    seen.add(key);
    total += file.bytes.length;
    if (total > limits.expandedBytes || seen.size > limits.archiveEntries) throw new ImportLimit("combined sources");
    if (isZip(file.bytes)) {
      report(inspection.diagnostics, file.path, "NESTED_ARCHIVE", "rejected", "archive", "Nested archives cannot be imported.", "none");
      return;
    }
    out.push(file);
  };
  for (const file of files) {
    signal?.throwIfAborted();
    if (!checkZipPath(file.path) || file.path.endsWith("/")) throw new ImportLimit("source path");
    if (/\.openweb$/i.test(file.path)) {
      report(inspection.diagnostics, file.path, "NATIVE_BACKUP", "rejected", "archive", "Use Restore OpenWeb project for native backups.", "none");
      continue;
    }
    if (isZip(file.bytes)) {
      const zip = readZipDirectory(file.bytes, {
        maxArchiveBytes: limits.archiveBytes, maxEntries: limits.archiveEntries, maxEntryBytes: limits.sourceBytes,
        maxTotalBytes: limits.expandedBytes, maxRatio: 150,
      });
      if (!zip.ok) {
        report(inspection.diagnostics, file.path, "ARCHIVE_REJECTED", "rejected", "archive", zip.issue, "none");
        continue;
      }
      const members = zip.entries.filter((entry) => !entry.directory);
      const paths = new Set(members.map((entry) => entry.path.toLowerCase()));
      if (members.some((entry) => entry.path.split("/").slice(0, -1).some((_, i, parts) =>
        paths.has(parts.slice(0, i + 1).join("/").toLowerCase())))) {
        report(inspection.diagnostics, file.path, "ARCHIVE_REJECTED", "rejected", "archive", "A file also claims a parent directory path.", "none");
        continue;
      }
      if (members.some((entry) => /(^|\/)manifest\.json$/i.test(entry.path) &&
          paths.has(entry.path.toLowerCase().replace(/manifest\.json$/, "project.json")))) {
        report(inspection.diagnostics, file.path, "NATIVE_BACKUP", "rejected", "archive", "This archive has a native backup layout. Use the restore workflow.", "none");
        continue;
      }
      const staged: ImportFile[] = [];
      for (const entry of members) {
        signal?.throwIfAborted();
        if (!sourceSuffix.test(entry.path)) {
          report(inspection.diagnostics, entry.path, "ARCHIVE_ENTRY_IGNORED", "unsupported", "file", "Only recognised source and raster files are inspected.", "none");
          continue;
        }
        const result = await extractZipEntry(file.bytes, entry, limits.sourceBytes);
        if (!result.ok) {
          report(inspection.diagnostics, file.path, "ARCHIVE_REJECTED", "rejected", "archive", result.issue, "none");
          staged.length = 0;
          break;
        }
        if (isZip(result.data)) {
          report(inspection.diagnostics, file.path, "NESTED_ARCHIVE", "rejected", "archive", "A source member contains another ZIP.", "none");
          staged.length = 0;
          break;
        }
        staged.push({ path: entry.path, bytes: result.data });
      }
      staged.forEach(append);
    } else if (sourceSuffix.test(file.path) && file.bytes.length <= limits.sourceBytes) {
      append(file);
    } else {
      report(inspection.diagnostics, file.path, "FILE_UNSUPPORTED", "rejected", "file", "Unrecognised format or source size over 2 MiB.", "none");
    }
  }
  return out.sort(comparePath);
}

/** Resolve only paths within the acquired in-memory file set. */
export function localPath(document: string, ref: string): string | undefined {
  if (ref.length > 2_048 || /[:?#\\%\s]/.test(ref) || ref.startsWith("/")) return undefined;
  const parts = document.split("/").slice(0, -1);
  for (const part of ref.split("/")) {
    if (part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join("/");
  return checkZipPath(path) ? path : undefined;
}

const remote = /^(?:https?:)?\/\//i;
const rasterData = /^data:(image\/(?:png|jpeg|webp|gif));base64,/i;
export async function discover(
  inspection: Inspection, files: ReadonlyMap<string, Uint8Array>, document: string, location: number,
  kind: Resource["kind"], ref: string, assetCache: Map<string, Partial<Resource>>,
): Promise<Resource> {
  if (inspection.resources.length >= limits.assetReferences) throw new ImportLimit("asset references");
  const resource: Resource = { document, location, kind, origin: "invalid" };
  inspection.resources.push(resource);
  const diagnostics = inspection.diagnostics;
  const missing = (code: string, reason: string, proposal: string) =>
    report(diagnostics, document, code, "missing", kind, reason, "style", location, proposal);
  if (remote.test(ref)) {
    resource.origin = "external";
    missing("EXTERNAL_RESOURCE", "External resources are left unresolved.", "Supply a licensed local resource or choose a replacement.");
    return resource;
  }
  let bytes: Uint8Array | undefined;
  let declared: string | undefined;
  const header = rasterData.exec(ref);
  if (header && ["image", "background", "responsive"].includes(kind)) {
    resource.origin = "embedded";
    const encoded = ref.slice(header[0].length);
    declared = header[1]?.toLowerCase();
    const size = encoded.length / 4 * 3 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
    if (size > limits.sourceBytes) throw new ImportLimit("base64 resource");
    if (encoded.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
      try {
        const decoded = atob(encoded);
        if (btoa(decoded) === encoded) {
          bytes = new Uint8Array(decoded.length);
          for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
        }
      } catch { /* Unsupported encoding is reported below. */ }
    }
  } else {
    const path = localPath(document, ref);
    if (path) {
      resource.origin = "local";
      bytes = files.get(path);
      if (!bytes) {
        missing("MISSING_LOCAL_RESOURCE", "The referenced file is absent from the supplied files.", "Select the companion file or choose a replacement.");
        return resource;
      }
    }
  }
  if (!bytes) {
    report(diagnostics, document, "RESOURCE_REJECTED", "unsafe", kind, "The resource path, scheme or encoding is unsupported.", "style", location);
    return resource;
  }
  if (!["image", "background", "responsive"].includes(kind)) return resource;
  resource.bytes = bytes.length;
  resource.sha256 = await sha256Hex(bytes);
  let cached = assetCache.get(resource.sha256);
  if (!cached) {
    const result = sniffImage(bytes);
    const pngHeader = !result.ok && result.reason === "too-large" && bytes.length >= 24 &&
      bytes.slice(0, 16).every((value, i) => value === [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82][i]) ?
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : undefined;
    cached = result.ok ? { width: result.info.width, height: result.info.height, asset: resource.sha256 } :
      { reason: result.reason, ...(pngHeader ? { declaredWidth: pngHeader.getUint32(16), declaredHeight: pngHeader.getUint32(20) } : {}) };
    assetCache.set(resource.sha256, cached);
    if (result.ok) inspection.assets.push({ sha256: resource.sha256, mime: result.info.mime, data: bytes, width: result.info.width, height: result.info.height });
  }
  Object.assign(resource, cached);
  if (bytes.length > IMAGE_LIMITS.maxBytes) {
    // IMP-1B: kept in memory (child only) so an explicit optimisation request can be bound to
    // these exact supplied bytes. Never a native asset, never persisted.
    if (inspection.oversized === undefined) inspection.oversized = new Map();
    if (inspection.oversized.size < 64) inspection.oversized.set(resource.sha256, bytes);
    report(diagnostics, document, "IMAGE_TOO_LARGE", "decision", kind,
      `${bytes.length} decoded bytes exceed the ${IMAGE_LIMITS.maxBytes}-byte native image limit.`, "style", location,
      "Keep the original. Supply a smaller local copy after comparing dimensions and visual quality.");
  } else if (!resource.asset) {
    report(diagnostics, document, "IMAGE_REJECTED", "unsafe", kind, "Image bytes did not pass the native raster checks.", "style", location);
  } else {
    const actual = inspection.assets.find((a) => a.sha256 === resource.asset)?.mime;
    if (declared && declared !== actual) {
      report(diagnostics, document, "IMAGE_TYPE_MISMATCH", "approximate", kind, "Image media type came from the bytes.", "none", location);
    }
  }
  return resource;
}
