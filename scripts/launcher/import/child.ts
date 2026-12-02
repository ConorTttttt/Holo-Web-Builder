/**
 * Website import (IMP-1A): the short-lived ISOLATED import process. Bundled into one file
 * (build-child.ts) and started only by import-host.ts inside a cgroup scope and a bubblewrap
 * sandbox (no network, no host filesystem except the Node runtime and this file, empty
 * environment). Reads ONE framed request from stdin, runs the detached importer, writes ONE framed
 * response to stdout and exits. It never opens a path of its own choosing: input is bytes.
 *
 * Protocol v2 (IMP-1B): convert replies carry the validated unresolved-image records; `optimise`
 * re-derives one oversized raster of the selected document from the supplied bytes ONLY and
 * returns one proposal (shared/optimise-protocol.ts). Codecs are embedded WebAssembly.
 */
import { readZipDirectory, extractZipEntry } from "../../../shared/zip.ts";
import {
  checkRequest,
  frame,
  IMPORT_PROTOCOL,
  unframe,
  type ConvertResponseHeader,
  type DocumentSummary,
  type InspectResponseHeader,
  type WireDiagnostic,
} from "../../../shared/import-protocol.ts";
import { checkOptimiseResponse, type OptimiseFields, type OptimiseResponseHeader } from "../../../shared/optimise-protocol.ts";
import { nativeComponentIndex } from "../../../shared/unresolved-images.ts";
import { buildBackup, sha256Hex } from "../../../ui/src/portable/backup.ts";
import { ImageDiagnosticsError, mapImageDiagnostics, type Identity } from "../../../ui/src/importing/image-diagnostics.ts";
import { optimiseRaster, sha256 } from "./optimise-worker.ts";
import { inspectFiles } from "../../../ui/src/importing/inspect.ts";
import { convertDocument } from "../../../ui/src/importing/convert.ts";
import { auditContent, reviewSummary } from "../../../ui/src/importing/audit.ts";
import { IMPORT_LIMITS, ImportLimit, type Diagnostic, type ImportFile, type Inspection } from "../../../ui/src/importing/model.ts";

const chunks: Buffer[] = [];
let size = 0;
const limit = 4 + IMPORT_PROTOCOL.maxHeaderBytes + IMPORT_PROTOCOL.maxRequestPayload;

const send = (h: InspectResponseHeader | ConvertResponseHeader | OptimiseResponseHeader, payload?: Uint8Array): void => {
  if (h.op === "optimise") {
    process.stdout.write(frame(h, payload), () => process.exit(0));
    return;
  }
  let out = frame(h, payload);
  // Complete or refused, never silently shortened: too many findings is an explicit rejection.
  if (h.diagnostics.length > IMPORT_PROTOCOL.maxDiagnostics || out.length - 4 - (payload?.length ?? 0) > IMPORT_PROTOCOL.maxHeaderBytes) {
    const limitDiag: WireDiagnostic = { code: "DIAGNOSTICS_LIMIT", disposition: "rejected", document: "", feature: "review",
      reason: "This selection produces more findings than an import review can show completely. Import fewer or simpler pages.", changes: "none" };
    out = frame(h.op === "inspect"
      ? { ...h, state: "rejected", documents: [], tokenFiles: [], diagnostics: [limitDiag], backupBytes: 0 }
      : { ...h, state: "rejected", review: null, diagnostics: [limitDiag], unresolvedImages: [], backupBytes: 0 });
  }
  process.stdout.write(out, () => process.exit(0));
};
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const wire = (d: Diagnostic): WireDiagnostic => ({
  code: d.code, disposition: d.disposition, document: d.document, feature: clip(d.feature, 80), reason: clip(d.reason, IMPORT_PROTOCOL.maxReason), changes: d.changes,
  ...(d.location === undefined ? {} : { offset: d.location }),
  ...(d.replacement === undefined ? {} : { replacement: clip(d.replacement, IMPORT_PROTOCOL.maxReason) }),
});
const budget = (e: ImportLimit): WireDiagnostic => ({
  code: `BUDGET_${e.boundary.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`.slice(0, 64), disposition: "rejected", document: "", feature: "import limits",
  reason: "The selection exceeds an import limit. Nothing was converted.", changes: "none",
});

function documents(inspection: Inspection): DocumentSummary[] {
  const firstBySha = new Map<string, string>();
  return inspection.documents.map((d) => {
    const duplicateOf = firstBySha.get(d.sha256) ?? null;
    if (duplicateOf === null) firstBySha.set(d.sha256, d.id);
    const tags = d.inventory.tags;
    return {
      id: d.id, bytes: d.bytes, language: clip(d.language, 35), widthHint: d.widthHint ?? null, duplicateOf,
      headings: ["h1", "h2", "h3", "h4", "h5", "h6"].reduce((n, t) => n + (tags[t] ?? 0), 0), links: d.inventory.links, images: tags["img"] ?? 0,
    };
  });
}

const imageLimit: WireDiagnostic = { code: "DIAGNOSTICS_LIMIT", disposition: "rejected", document: "", feature: "image review",
  reason: "This page has more image findings than an import review can show completely. Import a simpler page.", changes: "none" };

/**
 * IMP-1B optimise: re-run the importer on the supplied bytes, map the selected document's image
 * diagnostics and take the ONE oversized raster whose inert id was requested. The original's
 * bytes come only from this selection (never a path or URL); a pinned original digest must match.
 */
async function optimise(attempt: string, source: string, fields: OptimiseFields, files: ImportFile[]): Promise<void> {
  const fail = (state: "rejected" | "failed", reason: NonNullable<OptimiseResponseHeader["reason"]>): void =>
    send({ v: 2, op: "optimise", attempt, resourceId: fields.resourceId, originalSha256: fields.originalSha256, state, proposal: null, originalBytes: 0, candidateBytes: 0, reason });
  let original: Uint8Array | undefined;
  try {
    const inspection = await inspectFiles(files);
    const c = convertDocument(inspection, source);
    if (!c.ok) return fail("rejected", "resource_unavailable");
    const index = nativeComponentIndex(c.project.data);
    if (index === null) return fail("rejected", "resource_unavailable");
    const placeholders = [...index.values()].filter((n) => n.image && !n.hasAsset).length;
    const identities = new Map<string, Identity>();
    const records = await mapImageDiagnostics(c.imageEvidence, c.project.data, placeholders, sha256Hex, identities);
    const record = records.find((r) => r.resourceId === fields.resourceId);
    const identity = identities.get(fields.resourceId);
    if (record === undefined || record.reason !== "oversized_image" || !(record.supportedActions as readonly string[]).includes("optimise_oversized") || identity?.kind !== "bytes") return fail("rejected", "resource_unavailable");
    original = inspection.oversized?.get(identity.digest);
    if (original === undefined || sha256(original) !== identity.digest || (fields.originalSha256 !== null && fields.originalSha256 !== identity.digest)) return fail("rejected", "resource_unavailable");
  } catch (e) {
    const limit = e instanceof ImportLimit || e instanceof ImageDiagnosticsError;
    return fail(limit ? "rejected" : "failed", limit ? "resource_unavailable" : "codec_failure");
  }
  const r = await optimiseRaster(original, fields.mode, fields.maxSide, fields.quality);
  if (!r.ok) return fail(r.state, r.reason);
  const header: OptimiseResponseHeader = { v: 2, op: "optimise", attempt, resourceId: fields.resourceId, originalSha256: sha256(original), state: "ready",
    proposal: r.proposal, originalBytes: original.length, candidateBytes: r.candidate.length, reason: null };
  const payload = new Uint8Array(original.length + r.candidate.length);
  payload.set(original, 0);
  payload.set(r.candidate, original.length);
  // Self-check with the same strict guard the launcher and browser apply.
  if (checkOptimiseResponse(header, { attempt, ...fields }, payload.length) === null) return fail("failed", "codec_failure");
  send(header, payload);
}

/** The raw bytes of one source document (a loose file, or a member of one supplied ZIP). */
async function sourceText(files: readonly ImportFile[], id: string): Promise<string | null> {
  const loose = files.find((f) => f.path === id);
  const dec = new TextDecoder("utf-8", { fatal: true });
  if (loose) return dec.decode(loose.bytes);
  for (const f of files) {
    if (!/\.zip$/i.test(f.path)) continue;
    const dir = readZipDirectory(f.bytes, { maxArchiveBytes: IMPORT_LIMITS.archiveBytes, maxEntries: IMPORT_LIMITS.archiveEntries, maxEntryBytes: IMPORT_LIMITS.sourceBytes, maxTotalBytes: IMPORT_LIMITS.expandedBytes, maxRatio: 150 });
    if (!dir.ok) continue;
    const e = dir.entries.find((x) => x.path === id);
    if (!e) continue;
    const x = await extractZipEntry(f.bytes, e, IMPORT_LIMITS.sourceBytes);
    return x.ok ? dec.decode(x.data) : null;
  }
  return null;
}

process.stdin.on("data", (c: Buffer) => {
  size += c.length;
  if (size > limit) process.exit(3);
  chunks.push(c);
});
process.stdin.on("end", () => {
  void (async () => {
    const f = unframe(new Uint8Array(Buffer.concat(chunks)), IMPORT_PROTOCOL.maxRequestPayload);
    const req = f && checkRequest(f.header, f.payload.length);
    if (!f || !req) process.exit(4);
    let offset = 0;
    const files: ImportFile[] = req.files.map(({ path, size: n }) => ({ path, bytes: f.payload.slice(offset, (offset += n)) }));
    if (req.op === "optimise") return optimise(req.attempt, req.source, req, files);
    if (req.op === "inspect") {
      const empty = { embeddedImages: 0, localImages: 0, missingImages: 0, externalImages: 0, fonts: 0, icons: 0, stylesheets: 0 };
      try {
        const inspection = await inspectFiles(files);
        const docs = documents(inspection);
        const r = inspection.resources;
        const resources = {
          embeddedImages: r.filter((x) => (x.kind === "image" || x.kind === "background") && x.origin === "embedded").length,
          localImages: r.filter((x) => (x.kind === "image" || x.kind === "background") && x.origin === "local" && x.asset !== undefined).length,
          missingImages: r.filter((x) => (x.kind === "image" || x.kind === "background" || x.kind === "responsive") && x.asset === undefined && x.origin !== "external").length,
          externalImages: r.filter((x) => (x.kind === "image" || x.kind === "background" || x.kind === "responsive") && x.origin === "external").length,
          fonts: r.filter((x) => x.kind === "font").length, icons: r.filter((x) => x.kind === "icon").length, stylesheets: r.filter((x) => x.kind === "stylesheet").length,
        };
        const rejected = inspection.diagnostics.some((d) => d.disposition === "rejected");
        send({ v: 2, op: "inspect", attempt: req.attempt, state: rejected || docs.length === 0 ? "rejected" : "ready", documents: rejected ? [] : docs,
          tokenFiles: inspection.tokenFiles.slice(0, 24).map((t) => ({ id: t.id, tokens: Object.keys(t.resolved).length })), resources,
          diagnostics: inspection.diagnostics.map(wire), backupBytes: 0 });
      } catch (e) {
        send({ v: 2, op: "inspect", attempt: req.attempt, state: e instanceof ImportLimit ? "rejected" : "failed", documents: [], tokenFiles: [], resources: empty,
          diagnostics: e instanceof ImportLimit ? [budget(e)] : [], backupBytes: 0 });
      }
      return;
    }
    const source = req.source as string;
    const base = { v: 2 as const, op: "convert" as const, attempt: req.attempt, source, language: "", unresolvedImages: [] };
    try {
      const inspection = await inspectFiles(files);
      const c = convertDocument(inspection, source);
      const diagnostics = [...inspection.diagnostics.filter((d) => d.document === source || d.document === ""), ...c.diagnostics].map(wire);
      if (!c.ok) return send({ ...base, state: "rejected", review: null, diagnostics, backupBytes: 0 });
      const raw = await sourceText(files, source);
      const doc = inspection.documents.find((d) => d.id === source);
      if (raw === null || doc === undefined) return send({ ...base, state: "failed", review: null, diagnostics, backupBytes: 0 });
      const review = reviewSummary(auditContent(raw, doc, c.project, c.diagnostics));
      let unresolvedImages;
      try {
        // Bound to the ACTUAL converted components; validated (references, coverage, caps) before sending.
        unresolvedImages = await mapImageDiagnostics(c.imageEvidence, c.project.data, review.placeholders, sha256Hex);
      } catch (e) {
        if (!(e instanceof ImageDiagnosticsError)) throw e;
        return send({ ...base, state: "rejected", review: null, diagnostics: [imageLimit], backupBytes: 0 });
      }
      const b = await buildBackup({ name: "Imported website", project: c.project, assets: c.assets });
      if (!b.ok || b.backup.bytes.length > IMPORT_PROTOCOL.maxBackupBytes) return send({ ...base, state: "rejected", review: null, diagnostics, backupBytes: 0 });
      send({ ...base, language: clip(c.language, 35), state: "ready", review, diagnostics, unresolvedImages, backupBytes: b.backup.bytes.length }, b.backup.bytes);
    } catch (e) {
      send({ ...base, state: e instanceof ImportLimit ? "rejected" : "failed", review: null, diagnostics: e instanceof ImportLimit ? [budget(e)] : [], backupBytes: 0 });
    }
  })();
});
