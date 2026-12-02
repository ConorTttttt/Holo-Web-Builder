import { parentPort } from "node:worker_threads";
import { buildBackup } from "../portable/backup.ts";
import { inspectFiles } from "./inspect.ts";
import { convertDocument } from "./convert.ts";
import { IMPORT_LIMITS as limits } from "./model.ts";
import type { IsolatedRequest, IsolatedResult } from "./isolated.ts";

const port = parentPort;
if (!port) throw new Error("Run this experiment through its isolated host.");

port.once("message", async ({ files, source }: IsolatedRequest) => {
  try {
    port.postMessage({ state: "working" });
    const start = performance.now();
    const inspection = await inspectFiles(files);
    const inspected = performance.now();
    const selected = source ?? (inspection.documents.length === 1 ? inspection.documents[0]?.id : undefined);
    const candidate = selected ? convertDocument(inspection, selected) : undefined;
    const projected = performance.now();
    const issues = inspection.diagnostics.length + (candidate?.diagnostics.length ?? 0);
    if (!candidate?.ok) {
      port.postMessage({ state: "rejected", documents: inspection.documents.length, issues } satisfies IsolatedResult);
      return;
    }
    const result = await buildBackup({ name: "Isolated acceptance candidate", project: candidate.project, assets: candidate.assets });
    // Only a bounded native artifact crosses the boundary. Source trees and raw CSS stay inside it.
    if (!result.ok || result.backup.bytes.byteLength > limits.expandedBytes) {
      port.postMessage({ state: "rejected", documents: inspection.documents.length, issues } satisfies IsolatedResult);
      return;
    }
    const backup = new Uint8Array(result.backup.bytes);
    port.postMessage({
      state: "ready", backup, document: candidate.sourceDocument, issues,
      measurements: { inspectionMs: inspected - start, projectionMs: projected - inspected,
        backupMs: performance.now() - projected, heapUsed: process.memoryUsage().heapUsed },
    } satisfies IsolatedResult, [backup.buffer]);
  } catch {
    port.postMessage({ state: "failed" } satisfies IsolatedResult);
  }
});
