/**
 * IMP-0L research prototype (NOT product code): the wire protocol between a launcher and a
 * short-lived import process. One request, one response, then the process exits.
 *
 * Frame = 4-byte big-endian header length + UTF-8 JSON header + raw payload bytes.
 * Request header:  { v: 1, attempt, source, files: [{ path, size }] }, payload = the files' bytes in order.
 * Response header: { v: 1, attempt, state, diagnostics, backupBytes }, payload = native backup bytes.
 * Both directions are strictly validated; anything else is a protocol error.
 */
import { checkZipPath } from "../../shared/zip.ts";

export const PROTOCOL = {
  version: 1,
  maxHeaderBytes: 256 * 1024,
  /** Same as IMPORT_LIMITS.expandedBytes: the whole selection. */
  maxRequestPayload: 16 * 1024 * 1024,
  /** A native backup is bounded by the existing backup limits; keep a hard transport cap. */
  maxBackupBytes: 8 * 1024 * 1024,
  maxDiagnostics: 3_000,
  maxFiles: 96,
} as const;

export const ATTEMPT = /^[A-Za-z0-9_-]{22}$/;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const DISPOSITIONS = new Set(["exact", "faithful", "approximate", "decision", "unsupported", "missing", "unsafe", "rejected"]);
export type State = "ready" | "rejected" | "failed";
export interface WireDiagnostic { code: string; disposition: string; document?: string; offset?: number; feature: string; reason: string }
export interface RequestHeader { v: 1; attempt: string; source: string | null; files: { path: string; size: number }[] }
export interface ResponseHeader { v: 1; attempt: string; state: State; diagnostics: WireDiagnostic[]; backupBytes: number; truncated: boolean }

export function frame(header: unknown, payload: Uint8Array = new Uint8Array()): Uint8Array {
  const h = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + h.length + payload.length);
  new DataView(out.buffer).setUint32(0, h.length);
  out.set(h, 4);
  out.set(payload, 4 + h.length);
  return out;
}

/** Split one frame; null if malformed or over the caps. */
export function unframe(bytes: Uint8Array, maxPayload: number): { header: unknown; payload: Uint8Array } | null {
  if (bytes.length < 4) return null;
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  if (n === 0 || n > PROTOCOL.maxHeaderBytes || 4 + n > bytes.length || bytes.length - 4 - n > maxPayload) return null;
  try {
    const header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(4, 4 + n)));
    return { header, payload: bytes.subarray(4 + n) };
  } catch {
    return null;
  }
}

const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const keys = (o: Record<string, unknown>, k: string[]) => Object.keys(o).length === k.length && k.every((x) => Object.hasOwn(o, x));
const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max;

export function checkRequest(h: unknown, payloadLength: number): RequestHeader | null {
  if (!plain(h) || !keys(h, ["v", "attempt", "source", "files"]) || h["v"] !== 1 || typeof h["attempt"] !== "string" || !ATTEMPT.test(h["attempt"])) return null;
  if (!(h["source"] === null || (str(h["source"], 512) && checkZipPath(h["source"] as string)))) return null;
  const files = h["files"];
  if (!Array.isArray(files) || files.length === 0 || files.length > PROTOCOL.maxFiles) return null;
  let total = 0;
  for (const f of files) {
    if (!plain(f) || !keys(f, ["path", "size"]) || !str(f["path"], 512) || !checkZipPath(f["path"] as string)) return null;
    if (!Number.isSafeInteger(f["size"]) || (f["size"] as number) <= 0) return null;
    total += f["size"] as number;
  }
  return total === payloadLength && total <= PROTOCOL.maxRequestPayload ? (h as unknown as RequestHeader) : null;
}

export function checkResponse(h: unknown, attempt: string, payloadLength: number): ResponseHeader | null {
  if (!plain(h) || !keys(h, ["v", "attempt", "state", "diagnostics", "backupBytes", "truncated"]) || h["v"] !== 1) return null;
  if (h["attempt"] !== attempt) return null; // stale or foreign
  if (!["ready", "rejected", "failed"].includes(h["state"] as string) || typeof h["truncated"] !== "boolean") return null;
  if (!Number.isSafeInteger(h["backupBytes"]) || h["backupBytes"] !== payloadLength) return null;
  if ((h["state"] === "ready") !== payloadLength > 0) return null;
  const d = h["diagnostics"];
  if (!Array.isArray(d) || d.length > PROTOCOL.maxDiagnostics) return null;
  for (const x of d) {
    if (!plain(x) || !CODE.test(String(x["code"])) || !DISPOSITIONS.has(String(x["disposition"])) || !str(x["feature"], 80) || !str(x["reason"], 400)) return null;
    if (x["document"] !== undefined && !(str(x["document"], 512) && (x["document"] === "" || checkZipPath(x["document"] as string)))) return null;
    if (x["offset"] !== undefined && !(Number.isSafeInteger(x["offset"]) && (x["offset"] as number) >= 0)) return null;
    if (Object.keys(x).some((k) => !["code", "disposition", "document", "offset", "feature", "reason"].includes(k))) return null;
  }
  return h as unknown as ResponseHeader;
}
