/** Node-only acceptance experiment. This module is outside the product entry graph. */
import { Worker } from "node:worker_threads";
import { checkZipPath } from "../../../shared/zip.ts";
import { IMPORT_LIMITS as limits, type ImportFile } from "./model.ts";

export interface IsolatedRequest {
  files: readonly ImportFile[];
  source?: string;
}
interface WorkerMeasurements {
  inspectionMs: number;
  projectionMs: number;
  backupMs: number;
  heapUsed: number;
}
export type IsolatedResult =
  | { state: "ready"; backup: Uint8Array; document: string; measurements: WorkerMeasurements; issues: number }
  | { state: "rejected"; documents: number; issues: number }
  | { state: "cancelled" | "deadline" | "failed" | "input-limit" };

/** Check aggregate and per-file lengths before reading or copying bytes. */
export function checkInputSizes(files: readonly { path: string; size: number }[]): boolean {
  return files.length > 0 && files.length <= limits.archiveEntries &&
    files.every(({ path, size }) => checkZipPath(path) && !path.endsWith("/") &&
      Number.isSafeInteger(size) && size > 0 &&
      size <= (/\.zip$/i.test(path) ? limits.archiveBytes : limits.sourceBytes)) &&
    files.reduce((sum, file) => sum + file.size, 0) <= limits.expandedBytes;
}

export async function runIsolatedImport(
  request: IsolatedRequest, { signal, deadlineMs = 12_000, onStarted }: { signal?: AbortSignal; deadlineMs?: number; onStarted?: () => void } = {},
): Promise<IsolatedResult> {
  if (signal?.aborted) return { state: "cancelled" };
  if (!checkInputSizes(request.files.map(({ path, bytes }) => ({ path, size: bytes.byteLength }))) ||
    (request.source !== undefined && !checkZipPath(request.source))) return { state: "input-limit" };
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 60_000) return { state: "input-limit" };
  const started = performance.now();
  // Own each transferable buffer. The caller retains its local original bytes.
  const files = request.files.map(({ path, bytes }) => ({ path, bytes: new Uint8Array(bytes) }));
  const data = { files, source: request.source };
  const remaining = deadlineMs - (performance.now() - started);
  if (remaining <= 0) return { state: "deadline" };
  let worker: Worker;
  try {
    worker = new Worker(new URL("./isolated-worker.ts", import.meta.url), {
      // V8 old-generation limit, excluding externally allocated buffers and whole-process RSS.
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
  } catch {
    return { state: "failed" };
  }
  const result = await new Promise<IsolatedResult>((resolve) => {
    let settled = false;
    const finish = (value: IsolatedResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve(value);
    };
    const timer = setTimeout(() => finish({ state: "deadline" }), Math.max(0, deadlineMs - (performance.now() - started)));
    const abort = () => finish({ state: "cancelled" });
    signal?.addEventListener("abort", abort, { once: true });
    worker.on("message", (message: IsolatedResult | { state: "working" }) => {
      if (settled) return;
      if (performance.now() - started >= deadlineMs) finish({ state: "deadline" });
      else if (message.state !== "working") finish(message);
      else {
        try { onStarted?.(); }
        catch { finish({ state: "failed" }); }
      }
    });
    worker.once("error", () => finish({ state: "failed" }));
    worker.once("exit", () => finish({ state: "failed" }));
    if (signal?.aborted) abort();
    else {
      try { worker.postMessage(data, files.map((file) => file.bytes.buffer)); }
      catch { finish({ state: "failed" }); }
    }
  });
  await worker.terminate();
  return signal?.aborted ? { state: "cancelled" } : result;
}
