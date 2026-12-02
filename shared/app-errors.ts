/**
 * Structured application errors: the single boundary between raw failures
 * (conductor errors, network errors, exceptions) and anything a person or a log
 * can see.
 *
 * Design rules (docs/security/error-handling.md):
 * - An AppError carries a code from a closed set, a message taken ONLY from the
 *   fixed catalogue below, and optional diagnostics built ONLY from allowlisted,
 *   typed values (enum members, bounded integers).
 * - No text from a raw error is ever copied into an AppError. Raw messages are
 *   read only to choose a code; regular expressions select, they never redact.
 *   (Redaction would be a deny-list; this is an allow-list.)
 * - parseAppError() treats inbound JSON as untrusted and rebuilds the error from
 *   the catalogue, so a compromised or buggy peer cannot inject display text.
 *
 * This file is shared by the dev launcher (Node), scripts and the browser UI. It
 * must only use erasable TypeScript syntax and no runtime dependencies.
 */

export const APP_ERROR_CODES = [
  "CONDUCTOR_UNAVAILABLE",
  "CONDUCTOR_STARTING",
  "LAUNCHER_UNREACHABLE",
  "SESSION_REQUIRED",
  "SESSION_EXPIRED",
  "LAUNCH_LINK_INVALID",
  "ORIGIN_REJECTED",
  "AUTH_REJECTED",
  "CAPABILITY_REJECTED",
  "TIMEOUT",
  "NETWORK",
  "INVALID_INPUT",
  "OVERSIZED",
  "VALIDATION_FAILED",
  "NOT_FOUND",
  "UNSUPPORTED",
  "INTERNAL",
  // Milestone 3: persistence.
  "STALE_REVISION",
  "CONFLICT",
  "SAVE_OUTCOME_UNKNOWN",
  "UNSUPPORTED_MEDIA",
  "DNA_MISMATCH",
  // Milestone 5: publishing.
  "PUBLISHING_UNAVAILABLE",
  "STALE_RELEASE",
  "SITE_MISMATCH",
  "OP_ID_CONFLICT",
  "PUBLISH_OUTCOME_UNKNOWN",
  "CONFIRMATION_EXPIRED",
  "NOT_SAVED",
  // IMP-1A: website import (isolated import process).
  "IMPORT_UNAVAILABLE",
  "IMPORT_BUSY",
  "IMPORT_CANCELLED",
  "IMPORT_DEADLINE",
  "IMPORT_MEMORY",
  "IMPORT_FAILED",
] as const;
export type AppErrorCode = (typeof APP_ERROR_CODES)[number];

interface CatalogueEntry {
  message: string;
  retryable: boolean;
}

/** Plain-language messages. The ONLY source of user-visible error text. */
export const ERROR_CATALOGUE: Readonly<Record<AppErrorCode, CatalogueEntry>> = {
  CONDUCTOR_UNAVAILABLE: {
    message: "The local Holochain service is not running. Start the development launcher and try again.",
    retryable: true,
  },
  CONDUCTOR_STARTING: { message: "The local Holochain service is still starting. Try again in a moment.", retryable: true },
  LAUNCHER_UNREACHABLE: {
    message: "OpenWeb Studio cannot reach its local launcher. Check that the launcher is running.",
    retryable: true,
  },
  SESSION_REQUIRED: {
    message: "This window is not connected. Open the launch link shown by the development launcher.",
    retryable: false,
  },
  SESSION_EXPIRED: {
    message: "Your connection to the local launcher has ended. Open a new launch link from the launcher.",
    retryable: false,
  },
  LAUNCH_LINK_INVALID: {
    message: "This launch link has expired or was already used. Press Enter in the launcher terminal for a new one.",
    retryable: false,
  },
  ORIGIN_REJECTED: { message: "This request came from a page that is not allowed to use the launcher.", retryable: false },
  AUTH_REJECTED: { message: "The local Holochain service refused the connection credentials.", retryable: false },
  CAPABILITY_REJECTED: { message: "This action is not permitted for the current session.", retryable: false },
  TIMEOUT: { message: "The operation took too long and was stopped. Try again.", retryable: true },
  NETWORK: { message: "A local connection failed. Check that the launcher is still running.", retryable: true },
  INVALID_INPUT: { message: "Some of the information provided is not valid.", retryable: false },
  OVERSIZED: { message: "This is larger than the allowed size.", retryable: false },
  VALIDATION_FAILED: { message: "This project contains content that OpenWeb Studio does not allow.", retryable: false },
  NOT_FOUND: { message: "The requested item could not be found.", retryable: false },
  UNSUPPORTED: { message: "This feature is not available yet.", retryable: false },
  INTERNAL: { message: "Something went wrong. No details were recorded that could expose private data.", retryable: true },
  STALE_REVISION: {
    message: "This website was saved from somewhere else after you opened it. Your changes are still here and have not been saved.",
    retryable: false,
  },
  CONFLICT: { message: "Another change was being saved at the same moment. Nothing was saved. Try again.", retryable: true },
  SAVE_OUTCOME_UNKNOWN: {
    message: "OpenWeb Studio could not confirm whether the save finished. Your changes are still here; saving again will check first.",
    retryable: true,
  },
  UNSUPPORTED_MEDIA: { message: "This file is not a supported image. Use a PNG, JPEG, WebP or GIF image up to 1 MiB.", retryable: false },
  DNA_MISMATCH: {
    message: "The local data folder belongs to a different version of the application data format. Nothing was changed.",
    retryable: false,
  },
  PUBLISHING_UNAVAILABLE: {
    message: "Publishing is not available right now. Your websites are safe and you can keep editing and saving.",
    retryable: true,
  },
  STALE_RELEASE: {
    message: "A newer release of this website was recorded after you reviewed it. Nothing was published. Review the release again.",
    retryable: false,
  },
  SITE_MISMATCH: {
    message: "The public website this would be released under changed after your review. Nothing was published. Review the release again.",
    retryable: false,
  },
  OP_ID_CONFLICT: {
    message: "This publication request conflicts with an earlier one. Nothing was published. Review the release again.",
    retryable: false,
  },
  PUBLISH_OUTCOME_UNKNOWN: {
    message: "OpenWeb Studio could not confirm whether the release was recorded. Trying again will check first and never record it twice.",
    retryable: true,
  },
  CONFIRMATION_EXPIRED: {
    message: "This review has expired. Nothing was published. Review the release again.",
    retryable: false,
  },
  NOT_SAVED: { message: "Only saved versions can be published. Save your website first.", retryable: false },
  IMPORT_UNAVAILABLE: {
    message: "Website import is not available on this computer, because the protected import environment it needs is missing or switched off. Nothing was read or saved. You can still restore OpenWeb projects.",
    retryable: false,
  },
  IMPORT_BUSY: { message: "Another import is still being checked. Wait for it to finish or cancel it, then try again.", retryable: true },
  IMPORT_CANCELLED: { message: "The import was cancelled. Nothing was saved.", retryable: true },
  IMPORT_DEADLINE: { message: "Checking these files took too long, so it was stopped. Nothing was saved. Try fewer or smaller files.", retryable: true },
  IMPORT_MEMORY: { message: "Checking these files needed more memory than imports are allowed to use, so it was stopped. Nothing was saved. Try fewer or smaller files.", retryable: true },
  IMPORT_FAILED: { message: "These files could not be checked. Nothing was saved. Try again, or choose different files.", retryable: true },
};

/** Operations that may appear in diagnostics (allowlist). */
export const OPERATIONS = [
  "admin.connect",
  "admin.install",
  "admin.grant",
  "admin.revoke",
  "admin.token",
  "app.connect",
  "app.auth_probe",
  "zome.ping",
  "session.create",
  "session.end",
  "launcher.status",
  "project.validate",
  "project.load",
  "project.export_json",
  // Milestone 3: persistence (launcher endpoints and zome calls).
  "zome.create_site",
  "zome.list_sites",
  "zome.get_site",
  "zome.list_revisions",
  "zome.load_revision",
  "zome.save_revision",
  "zome.restore_revision",
  "zome.put_asset",
  "zome.get_asset",
  "project.save",
  "asset.put",
  "asset.get",
  // Milestone 5: publishing.
  "admin.install_publishing",
  "zome.publish",
  "zome.my_publication",
  "zome.get_release",
  "zome.site_info",
  "zome.site_history",
  "zome.release_receipts",
  "publish.prepare",
  "publish.confirm",
  "publish.state",
  "verify.evidence",
  // IMP-1A: website import.
  "import.inspect",
  "import.convert",
  "import.cancel",
  // IMP-1B: isolated image optimisation of an oversized raster under review.
  "import.optimise",
] as const;
export type Operation = (typeof OPERATIONS)[number];

/** @holochain/client 0.21.1 HolochainError names and conductor wire error types (allowlist). */
export const KNOWN_ERROR_NAMES = [
  "HolochainError",
  "InvalidTokenError",
  "ConnectionError",
  "ClientClosedWithPendingRequests",
  "WebsocketClosedError",
  "AppAuthenticationTokenMissing",
  "ConnectionUrlMissing",
  "AppNotFound",
  "ribosome_error",
  "zome_call_unauthorized",
  "zome_call_authentication_failed",
  "deserialization",
  "internal_error",
  "invalid_request",
  "cell_not_found",
  "app_not_installed",
  "countersigning_session_error",
  "TypeError",
  "Error",
  "AbortError",
  "SyntaxError",
] as const;
export type KnownErrorName = (typeof KNOWN_ERROR_NAMES)[number];

/** Diagnostic fields: only typed, allowlisted values. Never free text. */
export interface SafeDiagnostics {
  operation?: Operation;
  errorName?: KnownErrorName;
  /** WebSocket close code (1000..4999). */
  closeCode?: number;
  /** HTTP status (100..599). */
  httpStatus?: number;
}

export interface AppError {
  readonly code: AppErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly diagnostics?: SafeDiagnostics;
}

const CODE_SET: ReadonlySet<string> = new Set(APP_ERROR_CODES);
const OP_SET: ReadonlySet<string> = new Set(OPERATIONS);
const NAME_SET: ReadonlySet<string> = new Set(KNOWN_ERROR_NAMES);

export function isAppErrorCode(v: unknown): v is AppErrorCode {
  return typeof v === "string" && CODE_SET.has(v);
}

function intInRange(v: unknown, lo: number, hi: number): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined;
}

/** Build diagnostics, dropping any value not in an allowlist or range. */
export function safeDiagnostics(input: {
  operation?: unknown;
  errorName?: unknown;
  closeCode?: unknown;
  httpStatus?: unknown;
}): SafeDiagnostics | undefined {
  const d: { -readonly [K in keyof SafeDiagnostics]: SafeDiagnostics[K] } = {};
  if (typeof input.operation === "string" && OP_SET.has(input.operation)) d.operation = input.operation as Operation;
  if (typeof input.errorName === "string" && NAME_SET.has(input.errorName)) d.errorName = input.errorName as KnownErrorName;
  const cc = intInRange(input.closeCode, 1000, 4999);
  if (cc !== undefined) d.closeCode = cc;
  const hs = intInRange(input.httpStatus, 100, 599);
  if (hs !== undefined) d.httpStatus = hs;
  return Object.keys(d).length > 0 ? d : undefined;
}

export function appError(code: AppErrorCode, diag?: Parameters<typeof safeDiagnostics>[0]): AppError {
  const entry = ERROR_CATALOGUE[code];
  const diagnostics = diag === undefined ? undefined : safeDiagnostics(diag);
  return diagnostics === undefined
    ? { code, message: entry.message, retryable: entry.retryable }
    : { code, message: entry.message, retryable: entry.retryable, diagnostics };
}

/**
 * Rebuild an AppError from untrusted JSON (e.g. a launcher response). Unknown
 * codes become INTERNAL; the message always comes from the local catalogue.
 */
export function parseAppError(input: unknown): AppError {
  if (typeof input !== "object" || input === null) return appError("INTERNAL");
  const rec = input as Record<string, unknown>;
  const code = isAppErrorCode(rec["code"]) ? rec["code"] : "INTERNAL";
  const raw = rec["diagnostics"];
  const diag = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return appError(code, {
    operation: diag["operation"],
    errorName: diag["errorName"],
    closeCode: diag["closeCode"],
    httpStatus: diag["httpStatus"],
  });
}

/** Read a property without invoking getters on exotic objects or throwing. */
function readStringProp(e: unknown, key: string): string | undefined {
  if (typeof e !== "object" || e === null) return undefined;
  try {
    const desc = Object.getOwnPropertyDescriptor(e, key);
    const v = desc !== undefined && "value" in desc ? desc.value : (e as Record<string, unknown>)[key];
    return typeof v === "string" ? v : undefined;
  } catch {
    return undefined;
  }
}

/** First integer captured by `re` in `msg`, if any (used only for typed codes). */
function captureInt(msg: string, re: RegExp): number | undefined {
  const m = re.exec(msg);
  if (m === null || m[1] === undefined) return undefined;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Map any thrown value from a conductor/client/network operation to an
 * AppError. The raw message is inspected to pick a code and to extract integer
 * close/HTTP codes; it is never copied into the result.
 */
export function classifyError(e: unknown, operation: Operation): AppError {
  const name = readStringProp(e, "name");
  const msg = readStringProp(e, "message") ?? "";
  const errorName = name !== undefined && NAME_SET.has(name) ? name : undefined;
  const closeCode =
    captureInt(msg, /close (?:event )?code:? (\d{3,4})/) ?? undefined;
  const httpStatus = captureInt(msg, /server response: (\d{3})/);
  const diag = { operation, errorName, closeCode, httpStatus };

  if (name === "InvalidTokenError") return appError("AUTH_REJECTED", diag);
  if (name === "zome_call_unauthorized" || /not authorized with reason/i.test(msg)) {
    return appError("CAPABILITY_REJECTED", diag);
  }
  if (name === "zome_call_authentication_failed") return appError("AUTH_REJECTED", diag);
  // Guest error prefixes from our coordinator (docs/schema.md). Only the code is
  // taken from the message; its text is never copied.
  if (/\bSTALE:/.test(msg)) return appError("STALE_REVISION", diag);
  if (/\bSTALE_RELEASE:/.test(msg)) return appError("STALE_RELEASE", diag);
  if (/\bSITE_MISMATCH:/.test(msg)) return appError("SITE_MISMATCH", diag);
  if (/\bOP_ID_CONFLICT:/.test(msg)) return appError("OP_ID_CONFLICT", diag);
  if (/\bUNSUPPORTED_MEDIA:/.test(msg)) return appError("UNSUPPORTED_MEDIA", diag);
  if (/\bNOT_FOUND:/.test(msg)) return appError("NOT_FOUND", diag);
  // Strict chain-top ordering: a concurrent write moved the chain head; nothing was
  // written. (holochain_state 0.7.1 SourceChainError::HeadMoved display text.)
  if (/HeadMoved|source chain head has moved/.test(msg)) return appError("CONFLICT", diag);
  if (/\bOVERSIZED\b/.test(msg)) return appError("OVERSIZED", diag);
  if (/InvalidCommit|ValidationOutcome|\bInvalid\(/.test(msg)) return appError("VALIDATION_FAILED", diag); // "InvalidCommit error: …"
  if (/\bINVALID\b/.test(msg) && name === "ribosome_error") return appError("INVALID_INPUT", diag);
  if (/time(d)?[ -]?out/i.test(msg) || name === "AbortError") return appError("TIMEOUT", diag);
  if (httpStatus === 400 || httpStatus === 403) return appError("ORIGIN_REJECTED", diag);
  if (/ECONNREFUSED/.test(msg)) return appError("CONDUCTOR_UNAVAILABLE", diag);
  if (
    name === "ConnectionError" ||
    name === "WebsocketClosedError" ||
    name === "ClientClosedWithPendingRequests" ||
    /ECONNRESET|EPIPE|socket hang up/i.test(msg)
  ) {
    return appError("NETWORK", diag);
  }
  if (name === "app_not_installed" || name === "cell_not_found" || name === "AppNotFound") {
    return appError("NOT_FOUND", diag);
  }
  return appError("INTERNAL", diag);
}

/** One-line, log-safe rendering of an AppError (code + allowlisted diagnostics only). */
export function formatForLog(err: AppError): string {
  const d = err.diagnostics;
  const parts: string[] = [err.code];
  if (d?.operation !== undefined) parts.push(`op=${d.operation}`);
  if (d?.errorName !== undefined) parts.push(`name=${d.errorName}`);
  if (d?.closeCode !== undefined) parts.push(`close=${d.closeCode}`);
  if (d?.httpStatus !== undefined) parts.push(`http=${d.httpStatus}`);
  return parts.join(" ");
}

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AppError };
export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const err = <T = never>(error: AppError): Result<T> => ({ ok: false, error });
