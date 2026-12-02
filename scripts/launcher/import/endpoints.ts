/**
 * Website import (IMP-1A) launcher endpoints. Typed operations only: run one isolated inspection
 * or conversion of bytes the person selected, or cancel it. There is no path, process, shell or
 * filesystem parameter. Nothing here touches Holochain: a confirmed import is saved afterwards
 * through the existing `put_asset` + `create_site` endpoints, exactly like a restored backup.
 */
import { appError, type AppError } from "../../../shared/app-errors.ts";
import { ATTEMPT_PATTERN, IMPORT_PROTOCOL } from "../../../shared/import-protocol.ts";
import { checkOptimiseFields, type OptimiseFields } from "../../../shared/optimise-protocol.ts";
import { checkZipPath } from "../../../shared/zip.ts";
import { cancelImport, runImport, type FileBytes, type Isolation } from "./host.ts";

type Result = { ok: true; value: unknown } | { ok: false; error: AppError };
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const exact = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));

const OPTIMISE_KEYS = ["resourceId", "originalSha256", "mode", "maxSide", "quality"];
/** Strict decode of the run request; null for anything malformed (never partially accepted). */
export function parseRunRequest(body: unknown): { attempt: string; op: "inspect" | "convert" | "optimise"; source: string | null; files: FileBytes[]; optimise?: OptimiseFields } | null {
  if (!plain(body)) return null;
  const isOptimise = body["op"] === "optimise";
  if (!exact(body, ["attempt", "op", "source", "files", ...(isOptimise ? OPTIMISE_KEYS : [])])) return null;
  if (isOptimise && (Object.getPrototypeOf(body) !== Object.prototype || !checkOptimiseFields(body))) return null;
  const { attempt, op, source, files } = body;
  if (typeof attempt !== "string" || !ATTEMPT_PATTERN.test(attempt) || (op !== "inspect" && op !== "convert" && op !== "optimise")) return null;
  if (op === "inspect" ? source !== null : !(typeof source === "string" && source.length <= 512 && checkZipPath(source))) return null;
  if (!Array.isArray(files) || files.length === 0 || files.length > IMPORT_PROTOCOL.maxFiles) return null;
  const out: FileBytes[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const f of files as unknown[]) {
    if (!plain(f) || !exact(f, ["path", "dataBase64"])) return null;
    const { path, dataBase64 } = f;
    if (typeof path !== "string" || path.length > 512 || !checkZipPath(path) || path.endsWith("/") || seen.has(path.toLowerCase())) return null;
    if (typeof dataBase64 !== "string" || dataBase64.length % 4 !== 0 || !BASE64.test(dataBase64)) return null;
    const bytes = new Uint8Array(Buffer.from(dataBase64, "base64"));
    if (bytes.length === 0 || (total += bytes.length) > IMPORT_PROTOCOL.maxRequestPayload) return null;
    seen.add(path.toLowerCase());
    out.push({ path, bytes });
  }
  const optimise: OptimiseFields | undefined = isOptimise
    ? { resourceId: body["resourceId"] as string, originalSha256: body["originalSha256"] as string | null, mode: body["mode"] as OptimiseFields["mode"], maxSide: body["maxSide"] as number | null, quality: body["quality"] as number | null }
    : undefined;
  return { attempt, op, source: op === "inspect" ? null : (source as string), files: out, ...(optimise === undefined ? {} : { optimise }) };
}

export async function importRun(iso: Isolation, body: unknown): Promise<Result> {
  if (!iso.available) return { ok: false, error: appError("IMPORT_UNAVAILABLE", { operation: "import.inspect" }) };
  const req = parseRunRequest(body);
  if (req === null) return { ok: false, error: appError("INVALID_INPUT", { operation: "import.inspect" }) };
  const r = await runImport(iso, req.op, req.attempt, req.source, req.files, undefined, req.optimise);
  if (!r.ok) return r;
  if (r.op === "optimise") {
    const { v: _v, ...rest } = r.header;
    // Quarantined review data: shown for comparison only, never stored by the launcher.
    return { ok: true, value: { ...rest, originalBase64: Buffer.from(r.original).toString("base64"), candidateBase64: Buffer.from(r.candidate).toString("base64") } };
  }
  if (r.op === "inspect") {
    const { v: _v, backupBytes: _b, ...rest } = r.header;
    return { ok: true, value: rest };
  }
  const { v: _v, backupBytes: _b, ...rest } = r.header;
  return { ok: true, value: { ...rest, backupBase64: r.header.state === "ready" ? Buffer.from(r.backup).toString("base64") : null } };
}

export function importCancel(body: unknown): Result {
  if (!plain(body) || !exact(body, ["attempt"]) || typeof body["attempt"] !== "string" || !ATTEMPT_PATTERN.test(body["attempt"])) {
    return { ok: false, error: appError("INVALID_INPUT", { operation: "import.cancel" }) };
  }
  return { ok: true, value: { cancelled: cancelImport(body["attempt"]) } };
}
