/** Local research harness. Inputs stay untouched and the JSON contains aggregate evidence. */
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { performance } from "node:perf_hooks";
import { buildBackup, readBackup, sha256Hex } from "../src/portable/backup.ts";
import { generateStaticSite } from "../src/export/static-site.ts";
import { convertDocument } from "../src/importing/convert.ts";
import { inspectFiles } from "../src/importing/inspect.ts";
import { auditContent } from "../src/importing/audit.ts";
import { extractZipEntry, readZipDirectory } from "../../shared/zip.ts";
import { IMPORT_LIMITS, type Diagnostic } from "../src/importing/model.ts";

const hist = (items: readonly Diagnostic[]) => Object.fromEntries([...new Set(items.map((item) => item.code))].sort().map((code) =>
  [code, items.filter((item) => item.code === code).length]));

const archives = [];
for (const path of process.argv.slice(2)) {
  const size = (await stat(path)).size;
  if (size > IMPORT_LIMITS.archiveBytes) throw new Error("File exceeds the local harness read limit.");
  const bytes = new Uint8Array(await readFile(path));
  const layout = readZipDirectory(bytes, {
    maxArchiveBytes: IMPORT_LIMITS.archiveBytes, maxEntries: IMPORT_LIMITS.archiveEntries,
    maxEntryBytes: IMPORT_LIMITS.sourceBytes, maxTotalBytes: IMPORT_LIMITS.expandedBytes, maxRatio: 150,
  });
  const start = performance.now();
  const inspected = await inspectFiles([{ path: basename(path), bytes }]);
  const inspectionMs = Math.round(performance.now() - start);
  const documents = [];
  for (const doc of inspected.documents) {
    const t = performance.now();
    const candidate = convertDocument(inspected, doc.id);
    const conversionMs = Math.round(performance.now() - t);
    const summary = candidate.ok ? candidate.stats : null;
    const backup = candidate.ok ? await buildBackup({ name: "Research candidate", project: candidate.project, assets: candidate.assets }) : null;
    const reopened = backup?.ok ? await readBackup(backup.backup.bytes) : null;
    const exported = candidate.ok ? await generateStaticSite({
      name: "Research candidate", lang: candidate.language || "en", project: candidate.project, images: candidate.assets,
    }) : null;
    const member = layout.ok ? layout.entries.find((entry) => entry.path === doc.id) : undefined;
    const original = member ? await extractZipEntry(bytes, member, IMPORT_LIMITS.sourceBytes) : undefined;
    const sourceBytes = original?.ok ? original.data : bytes;
    const inspectionDiagnostics = inspected.diagnostics.filter((item) => item.document === doc.id);
    const content = candidate.ok ? auditContent(new TextDecoder("utf-8", { fatal: true }).decode(sourceBytes), doc, candidate.project,
      [...inspectionDiagnostics, ...candidate.diagnostics]) : [];
    documents.push({
      path: doc.id, bytes: doc.bytes, sha256: doc.sha256, language: doc.language, direction: doc.direction,
      widthHint: doc.widthHint, viewportSource: doc.widthHint ? "filename" : undefined, inventory: doc.inventory,
      tailwind: { requested: doc.tailwind.requested, configExtracted: doc.tailwind.config !== undefined,
        plugins: doc.tailwind.plugins, rejectedClasses: doc.tailwind.rejectedClasses },
      inspection: hist(inspectionDiagnostics),
      content,
      conversion: { native: summary, diagnostics: hist(candidate.diagnostics), ms: conversionMs,
        backupBytes: backup?.ok ? backup.backup.bytes.length : null, reopened: reopened?.ok ?? false,
        exportBytes: exported?.ok ? exported.site.totalBytes : null },
    });
  }
  archives.push({
    file: basename(path), bytes: size, sha256: await sha256Hex(bytes), inspectionMs,
    members: layout.ok ? layout.entries.map(({ path, directory, compressedSize, uncompressedSize, method }) =>
      ({ path, directory, compressedSize, uncompressedSize, method })) : [],
    diagnostics: hist(inspected.diagnostics), documents, comparisons: inspected.comparisons,
    tokens: inspected.tokenFiles.map((file) => ({ path: file.id, bytes: file.bytes, sha256: file.sha256, blocks: file.blocks,
      structured: Object.keys(file.tokens).length, resolved: Object.keys(file.resolved).length,
      groups: [...new Set(Object.keys(file.tokens).map((name) => name.split(".")[0]))].sort() })),
    assets: inspected.assets.map(({ data, ...asset }) => ({ ...asset, bytes: data.length })),
    resources: inspected.resources.map(({ document, location, kind, origin, bytes, sha256, width, height, reason, declaredWidth, declaredHeight }) =>
      ({ document, location, kind, origin, bytes, sha256, width, height, reason, declaredWidth, declaredHeight })),
  });
}
console.log(JSON.stringify({ version: 1, archives }, null, 2));
