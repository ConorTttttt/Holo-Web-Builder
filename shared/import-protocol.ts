/**
 * Website import (IMP-1A): the wire protocol between the launcher and its short-lived isolated
 * import process, and the browser-facing result DTOs. Pure and erasable TypeScript; shared by the
 * launcher, the child and the UI.
 *
 * Frame = 4-byte big-endian header length + UTF-8 JSON header + raw payload.
 *   request  header: { v, op, attempt, source, files: [{ path, size }] }   payload: file bytes in order
 *   response header: { v, op, attempt, state, ... }                       payload: native backup (convert only)
 * Every header is validated with exact key sets, closed enums, length caps and the attempt id;
 * anything else is a protocol error. The child never receives a filesystem path, only bytes.
 */
import { checkZipPath } from "./zip.ts";

export const IMPORT_PROTOCOL = {
  version: 1,
  maxHeaderBytes: 512 * 1024,
  /** = IMPORT_LIMITS.expandedBytes: the whole selection. */
  maxRequestPayload: 16 * 1024 * 1024,
  /** A native backup is bounded by the backup limits; this is the transport cap. */
  maxBackupBytes: 8 * 1024 * 1024,
  maxFiles: 96,
  maxDocuments: 24,
  maxDiagnostics: 3_000,
  maxReason: 400,
} as const;

export const ATTEMPT_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
export const DISPOSITIONS = ["exact", "faithful", "approximate", "decision", "unsupported", "missing", "unsafe", "rejected"] as const;
export type WireDisposition = (typeof DISPOSITIONS)[number];
export type ImportOp = "inspect" | "convert";

export interface WireDiagnostic {
  code: string;
  disposition: WireDisposition;
  document: string;
  offset?: number;
  feature: string;
  reason: string;
  replacement?: string;
  changes: "none" | "content" | "style" | "interaction";
}
export interface DocumentSummary {
  id: string;
  bytes: number;
  language: string;
  widthHint: number | null;
  /** Id of an earlier document with byte-identical content, or null. */
  duplicateOf: string | null;
  headings: number;
  links: number;
  images: number;
}
export interface ResourceSummary {
  embeddedImages: number;
  localImages: number;
  missingImages: number;
  externalImages: number;
  fonts: number;
  icons: number;
  stylesheets: number;
}
export interface ReviewFigures {
  textOriginal: number;
  textShared: number;
  textRetention: number;
  headingsOriginal: number;
  headingsNative: number;
  linksOriginal: number;
  linksNative: number;
  imagesOriginal: number;
  imagesNative: number;
  placeholders: number;
  groupsOmitted: number;
  duplicateNavigation: number;
}

export interface ImportRequestHeader {
  v: 1;
  op: ImportOp;
  attempt: string;
  /** Selected source document (convert); null for inspect. */
  source: string | null;
  files: { path: string; size: number }[];
}
export type ImportState = "ready" | "rejected" | "failed";
export interface InspectResponseHeader {
  v: 1;
  op: "inspect";
  attempt: string;
  state: ImportState;
  documents: DocumentSummary[];
  /** DESIGN.md / token files: inspected only, never applied (IMP-1A). */
  tokenFiles: { id: string; tokens: number }[];
  resources: ResourceSummary;
  diagnostics: WireDiagnostic[];
  backupBytes: 0;
}
export interface ConvertResponseHeader {
  v: 1;
  op: "convert";
  attempt: string;
  state: ImportState;
  source: string;
  language: string;
  review: ReviewFigures | null;
  diagnostics: WireDiagnostic[];
  backupBytes: number;
}
export type ImportResponseHeader = InspectResponseHeader | ConvertResponseHeader;

export function frame(header: unknown, payload: Uint8Array = new Uint8Array()): Uint8Array {
  const h = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + h.length + payload.length);
  new DataView(out.buffer).setUint32(0, h.length);
  out.set(h, 4);
  out.set(payload, 4 + h.length);
  return out;
}

export function unframe(bytes: Uint8Array, maxPayload: number): { header: unknown; payload: Uint8Array } | null {
  if (bytes.length < 4) return null;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (n === 0 || n > IMPORT_PROTOCOL.maxHeaderBytes || 4 + n > bytes.length || bytes.length - 4 - n > maxPayload) return null;
  try {
    return { header: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(4, 4 + n))) as unknown, payload: bytes.subarray(4 + n) };
  } catch {
    return null;
  }
}

// ---- validation ------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const plain = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const exact = (o: Obj, required: readonly string[], optional: readonly string[] = []) =>
  required.every((k) => Object.hasOwn(o, k)) && Object.keys(o).every((k) => required.includes(k) || optional.includes(k));
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const docId = (v: unknown): v is string => text(v, 512) && (v === "" || checkZipPath(v));

export function checkRequest(h: unknown, payloadLength: number): ImportRequestHeader | null {
  if (!plain(h) || !exact(h, ["v", "op", "attempt", "source", "files"]) || h["v"] !== 1) return null;
  if (h["op"] !== "inspect" && h["op"] !== "convert") return null;
  if (typeof h["attempt"] !== "string" || !ATTEMPT_PATTERN.test(h["attempt"])) return null;
  if (h["op"] === "inspect" ? h["source"] !== null : !(docId(h["source"]) && h["source"] !== "")) return null;
  const files = h["files"];
  if (!Array.isArray(files) || files.length === 0 || files.length > IMPORT_PROTOCOL.maxFiles) return null;
  let total = 0;
  const seen = new Set<string>();
  for (const f of files as unknown[]) {
    if (!plain(f) || !exact(f, ["path", "size"]) || !text(f["path"], 512) || !checkZipPath(f["path"] as string) || !Number.isSafeInteger(f["size"]) || (f["size"] as number) <= 0) return null;
    const key = (f["path"] as string).toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    total += f["size"] as number;
  }
  return total === payloadLength && total <= IMPORT_PROTOCOL.maxRequestPayload ? (h as unknown as ImportRequestHeader) : null;
}

function checkDiagnostics(v: unknown): v is WireDiagnostic[] {
  if (!Array.isArray(v) || v.length > IMPORT_PROTOCOL.maxDiagnostics) return false;
  for (const d of v as unknown[]) {
    if (!plain(d) || !exact(d, ["code", "disposition", "document", "feature", "reason", "changes"], ["offset", "replacement"])) return false;
    if (!CODE.test(String(d["code"])) || !(DISPOSITIONS as readonly string[]).includes(String(d["disposition"]))) return false;
    if (!docId(d["document"]) || !text(d["feature"], 80) || !text(d["reason"], IMPORT_PROTOCOL.maxReason)) return false;
    if (!["none", "content", "style", "interaction"].includes(String(d["changes"]))) return false;
    if (d["offset"] !== undefined && !count(d["offset"])) return false;
    if (d["replacement"] !== undefined && !text(d["replacement"], IMPORT_PROTOCOL.maxReason)) return false;
  }
  return true;
}
const REVIEW_KEYS = ["textOriginal", "textShared", "textRetention", "headingsOriginal", "headingsNative", "linksOriginal", "linksNative", "imagesOriginal", "imagesNative", "placeholders", "groupsOmitted", "duplicateNavigation"] as const;
function checkReview(v: unknown): v is ReviewFigures | null {
  if (v === null) return true;
  if (!plain(v) || !exact(v, REVIEW_KEYS)) return false;
  for (const k of REVIEW_KEYS) {
    if (k === "textRetention") {
      if (typeof v[k] !== "number" || !((v[k] as number) >= 0 && (v[k] as number) <= 1)) return false;
    } else if (!count(v[k])) return false;
  }
  return true;
}
const RESOURCE_KEYS = ["embeddedImages", "localImages", "missingImages", "externalImages", "fonts", "icons", "stylesheets"] as const;

/** Validate a child's response for THIS attempt and operation; null = protocol error (stale, foreign or malformed). */
export function checkResponse(h: unknown, expected: { attempt: string; op: ImportOp }, payloadLength: number): ImportResponseHeader | null {
  if (!plain(h) || h["v"] !== 1 || h["attempt"] !== expected.attempt || h["op"] !== expected.op) return null;
  if (!["ready", "rejected", "failed"].includes(String(h["state"])) || !checkDiagnostics(h["diagnostics"])) return null;
  if (!Number.isSafeInteger(h["backupBytes"]) || h["backupBytes"] !== payloadLength) return null;
  if (expected.op === "inspect") {
    if (!exact(h, ["v", "op", "attempt", "state", "documents", "tokenFiles", "resources", "diagnostics", "backupBytes"]) || payloadLength !== 0) return null;
    const docs = h["documents"];
    if (!Array.isArray(docs) || docs.length > IMPORT_PROTOCOL.maxDocuments) return null;
    const ids = new Set<string>();
    for (const d of docs as unknown[]) {
      if (!plain(d) || !exact(d, ["id", "bytes", "language", "widthHint", "duplicateOf", "headings", "links", "images"])) return null;
      if (!docId(d["id"]) || d["id"] === "" || ids.has(d["id"] as string) || !count(d["bytes"]) || !text(d["language"], 35)) return null;
      if (!(d["widthHint"] === null || (count(d["widthHint"]) && (d["widthHint"] as number) <= 10_000))) return null;
      if (!(d["duplicateOf"] === null || (typeof d["duplicateOf"] === "string" && ids.has(d["duplicateOf"])))) return null;
      if (!count(d["headings"]) || !count(d["links"]) || !count(d["images"])) return null;
      ids.add(d["id"] as string);
    }
    const tf = h["tokenFiles"];
    if (!Array.isArray(tf) || tf.length > 24 || !(tf as unknown[]).every((t) => plain(t) && exact(t, ["id", "tokens"]) && docId(t["id"]) && count(t["tokens"]))) return null;
    const r = h["resources"];
    if (!plain(r) || !exact(r, RESOURCE_KEYS) || !RESOURCE_KEYS.every((k) => count(r[k]))) return null;
    if ((h["state"] === "ready") !== docs.length > 0) return null;
  } else {
    if (!exact(h, ["v", "op", "attempt", "state", "source", "language", "review", "diagnostics", "backupBytes"])) return null;
    if (!docId(h["source"]) || !text(h["language"], 35) || !checkReview(h["review"])) return null;
    if ((h["state"] === "ready") !== payloadLength > 0 || (h["state"] === "ready") !== (h["review"] !== null)) return null;
    if (payloadLength > IMPORT_PROTOCOL.maxBackupBytes) return null;
  }
  return h as unknown as ImportResponseHeader;
}
