/**
 * Browser side of website import (IMP-1A): typed calls to the launcher's isolated import process.
 * Only the person's selected files travel, as bytes. Results for any other attempt are ignored.
 */
import type { ConvertResponseHeader, InspectResponseHeader } from "../../../shared/import-protocol";
import { ATTEMPT_PATTERN, checkResponse, IMPORT_PROTOCOL } from "../../../shared/import-protocol";
import { checkOptimiseResponse, OPT, type OptimiseFields, type OptimiseResponseHeader } from "../../../shared/optimise-protocol";
import { sniffImage } from "../../../shared/image-sniff";
import { sha256Hex } from "../domain/content";
import { API_PATHS } from "../../../shared/launcher-api";
import { appError, type Result } from "../../../shared/app-errors";
import { persistenceCall } from "../launcher/client";

export type InspectResult = Omit<InspectResponseHeader, "v" | "backupBytes">;
export type ConvertResult = Omit<ConvertResponseHeader, "v" | "backupBytes"> & { backup: Uint8Array | null };

export function newAttempt(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toBase64(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

type Files = readonly { path: string; bytes: Uint8Array }[];
const body = (attempt: string, op: "inspect" | "convert" | "optimise", source: string | null, files: Files) => ({ attempt, op, source, files: files.map((f) => ({ path: f.path, dataBase64: toBase64(f.bytes) })) });

/** Re-validate the launcher's reply with the same strict rules the launcher applied to the child. */
export async function inspectImport(attempt: string, files: Files): Promise<Result<InspectResult>> {
  if (!ATTEMPT_PATTERN.test(attempt)) return { ok: false, error: appError("INVALID_INPUT") };
  const r = await persistenceCall<InspectResult>(API_PATHS.importRun, body(attempt, "inspect", null, files));
  if (!r.ok) return r;
  if (checkResponse({ ...r.value, v: IMPORT_PROTOCOL.version, backupBytes: 0 }, { attempt, op: "inspect" }, 0) === null) return { ok: false, error: appError("IMPORT_FAILED", { operation: "import.inspect" }) };
  return r;
}

export async function convertImport(attempt: string, source: string, files: Files): Promise<Result<ConvertResult>> {
  const r = await persistenceCall<Omit<ConvertResponseHeader, "v" | "backupBytes"> & { backupBase64: string | null }>(API_PATHS.importRun, body(attempt, "convert", source, files));
  if (!r.ok) return r;
  const { backupBase64, ...rest } = r.value;
  const backup = typeof backupBase64 === "string" ? fromBase64(backupBase64) : null;
  if (checkResponse({ ...rest, v: IMPORT_PROTOCOL.version, backupBytes: backup?.length ?? 0 }, { attempt, op: "convert", source }, backup?.length ?? 0) === null) return { ok: false, error: appError("IMPORT_FAILED", { operation: "import.convert" }) };
  return { ok: true, value: { ...rest, backup } };
}

export type OptimiseResult = Omit<OptimiseResponseHeader, "v"> & { original: Uint8Array | null; candidate: Uint8Array | null };
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const canonical = (s: unknown, maxBytes: number): s is string => typeof s === "string" && s.length % 4 === 0 && s.length <= Math.ceil(maxBytes / 3) * 4 && BASE64.test(s);

/**
 * IMP-1B: one isolated optimisation proposal for an oversized raster of the conversion under
 * review. The browser re-validates the reply with the same strict rules, checks both digests and
 * the native sniff of the proposal itself, and treats the bytes as quarantined review data.
 */
export async function optimiseImport(attempt: string, source: string, files: Files, fields: OptimiseFields): Promise<Result<OptimiseResult>> {
  const operation = "import.optimise" as const;
  if (!ATTEMPT_PATTERN.test(attempt)) return { ok: false, error: appError("INVALID_INPUT", { operation }) };
  const r = await persistenceCall<Omit<OptimiseResponseHeader, "v"> & { originalBase64: string; candidateBase64: string }>(API_PATHS.importRun, { ...body(attempt, "optimise", source, files), ...fields });
  if (!r.ok) return r;
  const { originalBase64, candidateBase64, ...rest } = r.value;
  if (!canonical(originalBase64, OPT.inputBytes) || !canonical(candidateBase64, OPT.assetBytes)) return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
  const original = fromBase64(originalBase64);
  const candidate = fromBase64(candidateBase64);
  const h = checkOptimiseResponse({ ...rest, v: 2 }, { attempt, ...fields }, original.length + candidate.length);
  if (h === null) return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
  if (h.state !== "ready") return { ok: true, value: { ...rest, original: null, candidate: null } };
  const sniff = sniffImage(candidate);
  if (original.length !== h.originalBytes || candidate.length !== h.candidateBytes || (await sha256Hex(original)) !== h.originalSha256 || (await sha256Hex(candidate)) !== h.proposal.sha256 ||
    !sniff.ok || sniff.info.mime !== `image/${h.proposal.proposed.format}` || sniff.info.width !== h.proposal.proposed.width || sniff.info.height !== h.proposal.proposed.height) {
    return { ok: false, error: appError("IMPORT_FAILED", { operation }) };
  }
  return { ok: true, value: { ...rest, original, candidate } };
}

export function cancelImport(attempt: string): Promise<Result<{ cancelled: boolean }>> {
  return persistenceCall<{ cancelled: boolean }>(API_PATHS.importCancel, { attempt });
}
