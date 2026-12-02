/**
 * Browser side of website import (IMP-1A): typed calls to the launcher's isolated import process.
 * Only the person's selected files travel, as bytes. Results for any other attempt are ignored.
 */
import type { ConvertResponseHeader, InspectResponseHeader } from "../../../shared/import-protocol";
import { ATTEMPT_PATTERN, checkResponse } from "../../../shared/import-protocol";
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
const body = (attempt: string, op: "inspect" | "convert", source: string | null, files: Files) => ({ attempt, op, source, files: files.map((f) => ({ path: f.path, dataBase64: toBase64(f.bytes) })) });

/** Re-validate the launcher's reply with the same strict rules the launcher applied to the child. */
export async function inspectImport(attempt: string, files: Files): Promise<Result<InspectResult>> {
  if (!ATTEMPT_PATTERN.test(attempt)) return { ok: false, error: appError("INVALID_INPUT") };
  const r = await persistenceCall<InspectResult>(API_PATHS.importRun, body(attempt, "inspect", null, files));
  if (!r.ok) return r;
  if (checkResponse({ ...r.value, v: 1, backupBytes: 0 }, { attempt, op: "inspect" }, 0) === null) return { ok: false, error: appError("IMPORT_FAILED", { operation: "import.inspect" }) };
  return r;
}

export async function convertImport(attempt: string, source: string, files: Files): Promise<Result<ConvertResult>> {
  const r = await persistenceCall<Omit<ConvertResponseHeader, "v" | "backupBytes"> & { backupBase64: string | null }>(API_PATHS.importRun, body(attempt, "convert", source, files));
  if (!r.ok) return r;
  const { backupBase64, ...rest } = r.value;
  const backup = typeof backupBase64 === "string" ? fromBase64(backupBase64) : null;
  if (checkResponse({ ...rest, v: 1, backupBytes: backup?.length ?? 0 }, { attempt, op: "convert" }, backup?.length ?? 0) === null) return { ok: false, error: appError("IMPORT_FAILED", { operation: "import.convert" }) };
  return { ok: true, value: { ...rest, backup } };
}

export function cancelImport(attempt: string): Promise<Result<{ cancelled: boolean }>> {
  return persistenceCall<{ cancelled: boolean }>(API_PATHS.importCancel, { attempt });
}
