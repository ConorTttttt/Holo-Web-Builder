/**
 * Independent release verification, protocol `openweb-release-verification/1`
 * (docs/formats/release-verification.md; ADR 0015, ADR 0017).
 *
 * Independent of the editor: this file imports nothing from ui/ and re-implements the
 * `openweb-static-site/1` manifest rules from their specification, so a verifier never
 * trusts the generator that produced the files. Shared by the launcher, the CLI
 * (scripts/openweb-verify.ts) and the browser UI. Erasable TypeScript only.
 *
 * It answers separate questions and NEVER combines them into a trust or safety score:
 *   1 files match the supplied manifest            5 author is the expected publisher
 *   2 manifest matches the release digest          6 historical vs latest KNOWN release
 *   3 release is a valid Holochain record          7 conflicting histories observed or not
 *   4 release belongs to the expected website      8 the evidence is sufficient
 * Domain control, real-world identity, organisation, credential status, revocation
 * and website safety are NOT implemented and are always reported as such.
 */
import { checkZipPath, extractZipEntry, readZipDirectory } from "./zip.ts";

export const VERIFICATION_PROTOCOL = "openweb-release-verification/1" as const;
export const EVIDENCE_PROTOCOL = "openweb-release-evidence/1" as const;
export const PUBLISHING_PROTOCOL = "openweb-publishing/1" as const;
export const MANIFEST_PATH = "openweb-manifest.json" as const;
export const SUPPORTED_MANIFEST_FORMAT = "openweb-static-site/1" as const;
export const SUPPORTED_DIGEST_ALGORITHM = "sha-256" as const;
export const SUPPORTED_RELEASE_SCHEMA = 1 as const;

/** Resource limits (a hostile input must not exhaust the verifier). */
export const VERIFY_LIMITS = {
  maxFiles: 1000,
  maxTotalBytes: 8 * 1024 * 1024,
  maxManifestBytes: 512 * 1024,
  maxHistory: 1000,
  /** Evidence older than this is "not current" (property 8). */
  maxEvidenceAgeMs: 15 * 60 * 1000,
} as const;

const HEX64 = /^[0-9a-f]{64}$/;
/** HoloHash base64url forms (prefix fixes the hash type). */
export const ACTION_HASH_B64 = /^uhCkk[A-Za-z0-9_-]{48}$/;
export const AGENT_KEY_B64 = /^uhCAk[A-Za-z0-9_-]{48}$/;
export const DNA_HASH_B64 = /^uhC0k[A-Za-z0-9_-]{48}$/;

// ------------------------------------------------------------------ 1. files

export type FileIssueCode =
  | "MANIFEST_MISSING"
  | "MANIFEST_INVALID"
  | "MANIFEST_NOT_CANONICAL"
  | "MANIFEST_UNSUPPORTED"
  | "UNSAFE_PATH"
  | "MISSING_FILE"
  | "SIZE_MISMATCH"
  | "ALTERED_FILE"
  | "UNEXPECTED_FILE"
  | "TOO_LARGE"
  | "ARCHIVE_INVALID";

export interface FileIssue {
  code: FileIssueCode;
  path?: string;
}

export interface FileCheck {
  /** True only when every listed file is present and identical, and nothing else is present. */
  ok: boolean;
  /** SHA-256 of the manifest bytes as supplied (null when there is no manifest). */
  manifestDigest: string | null;
  listedFiles: number;
  issues: FileIssue[];
}

export async function sha256HexOf(data: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return s;
}

interface ManifestFile {
  path: string;
  bytes: number;
  sha256: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v) as unknown;
  return p === Object.prototype || p === null;
}

function keysExactly(o: Record<string, unknown>, keys: readonly string[]): boolean {
  const k = Object.keys(o);
  return k.length === keys.length && k.every((x, i) => x === keys[i]);
}

/** Parse + check the manifest. Canonical form is re-derived and compared byte for byte. */
function parseManifest(bytes: Uint8Array): { ok: true; files: ManifestFile[] } | { ok: false; issue: FileIssue } {
  if (bytes.length > VERIFY_LIMITS.maxManifestBytes) return { ok: false, issue: { code: "TOO_LARGE", path: MANIFEST_PATH } };
  let text: string;
  let v: unknown;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    v = JSON.parse(text);
  } catch {
    return { ok: false, issue: { code: "MANIFEST_INVALID" } };
  }
  if (!isPlainObject(v) || !keysExactly(v, ["format", "formatVersion", "generator", "files"])) {
    return { ok: false, issue: { code: "MANIFEST_INVALID" } };
  }
  if (v["format"] !== "openweb-static-site" || v["formatVersion"] !== 1) return { ok: false, issue: { code: "MANIFEST_UNSUPPORTED" } };
  const gen = v["generator"];
  if (typeof gen !== "string" || !/^[a-z0-9.-]{1,48}\/[0-9]{1,6}$/.test(gen)) return { ok: false, issue: { code: "MANIFEST_INVALID" } };
  const list = v["files"];
  if (!Array.isArray(list) || list.length > VERIFY_LIMITS.maxFiles) return { ok: false, issue: { code: list instanceof Array ? "TOO_LARGE" : "MANIFEST_INVALID" } };
  const files: ManifestFile[] = [];
  for (const f of list as unknown[]) {
    if (!isPlainObject(f) || !keysExactly(f, ["path", "bytes", "sha256"])) return { ok: false, issue: { code: "MANIFEST_INVALID" } };
    const { path, bytes: size, sha256 } = f as { path: unknown; bytes: unknown; sha256: unknown };
    if (typeof path !== "string" || !checkZipPath(path) || path.endsWith("/") || path === MANIFEST_PATH) {
      return { ok: false, issue: typeof path === "string" ? { code: "UNSAFE_PATH", path: path.slice(0, 200) } : { code: "UNSAFE_PATH" } };
    }
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 || typeof sha256 !== "string" || !HEX64.test(sha256)) {
      return { ok: false, issue: { code: "MANIFEST_INVALID", path } };
    }
    files.push({ path, bytes: size, sha256 });
  }
  for (let i = 1; i < files.length; i++) {
    if (!((files[i - 1] as ManifestFile).path < (files[i] as ManifestFile).path)) return { ok: false, issue: { code: "MANIFEST_NOT_CANONICAL" } };
  }
  const canonical = JSON.stringify({ format: "openweb-static-site", formatVersion: 1, generator: gen, files: files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 })) });
  if (canonical !== text) return { ok: false, issue: { code: "MANIFEST_NOT_CANONICAL" } };
  return { ok: true, files };
}

/**
 * Verify a set of website files (path -> bytes) against the manifest among them.
 * Every listed file must be present with the listed size and SHA-256; nothing else may
 * be present. The returned digest is of the manifest exactly as supplied.
 */
export async function verifyWebsiteFiles(files: ReadonlyMap<string, Uint8Array>): Promise<FileCheck> {
  const issues: FileIssue[] = [];
  let total = 0;
  for (const [p, d] of files) {
    total += d.length;
    if (!checkZipPath(p) || p.endsWith("/")) issues.push({ code: "UNSAFE_PATH", path: p.slice(0, 200) });
  }
  if (files.size > VERIFY_LIMITS.maxFiles + 1 || total > VERIFY_LIMITS.maxTotalBytes) {
    return { ok: false, manifestDigest: null, listedFiles: 0, issues: [{ code: "TOO_LARGE" }] };
  }
  const manifestBytes = files.get(MANIFEST_PATH);
  if (manifestBytes === undefined) return { ok: false, manifestDigest: null, listedFiles: 0, issues: [...issues, { code: "MANIFEST_MISSING" }] };
  const manifestDigest = await sha256HexOf(manifestBytes);
  const m = parseManifest(manifestBytes);
  if (!m.ok) return { ok: false, manifestDigest, listedFiles: 0, issues: [...issues, m.issue] };
  const listed = new Set<string>();
  for (const f of m.files) {
    listed.add(f.path);
    const data = files.get(f.path);
    if (data === undefined) issues.push({ code: "MISSING_FILE", path: f.path });
    else if (data.length !== f.bytes) issues.push({ code: "SIZE_MISMATCH", path: f.path });
    else if ((await sha256HexOf(data)) !== f.sha256) issues.push({ code: "ALTERED_FILE", path: f.path });
  }
  for (const p of files.keys()) {
    if (p !== MANIFEST_PATH && !listed.has(p)) issues.push({ code: "UNEXPECTED_FILE", path: p.slice(0, 200) });
  }
  return { ok: issues.length === 0, manifestDigest, listedFiles: m.files.length, issues };
}

/** Read a `-website.zip` with the strict reader (no extraction to disk). */
export async function readWebsiteZip(bytes: Uint8Array): Promise<{ ok: true; files: Map<string, Uint8Array> } | { ok: false; issue: FileIssue }> {
  const dir = readZipDirectory(bytes, {
    maxArchiveBytes: VERIFY_LIMITS.maxTotalBytes + 1024 * 1024,
    maxEntries: VERIFY_LIMITS.maxFiles + 1,
    maxEntryBytes: VERIFY_LIMITS.maxTotalBytes,
    maxTotalBytes: VERIFY_LIMITS.maxTotalBytes,
    maxRatio: 200,
  });
  if (!dir.ok) return { ok: false, issue: { code: dir.issue === "TOO_LARGE" || dir.issue === "TOO_MANY_ENTRIES" ? "TOO_LARGE" : "ARCHIVE_INVALID" } };
  const files = new Map<string, Uint8Array>();
  for (const e of dir.entries) {
    if (e.directory) continue;
    const r = await extractZipEntry(bytes, e, VERIFY_LIMITS.maxTotalBytes);
    if (!r.ok) return { ok: false, issue: { code: "ARCHIVE_INVALID", path: e.path } };
    files.set(e.path, r.data);
  }
  return { ok: true, files };
}

// ------------------------------------------------------------------ 2. evidence

/** One release as observed through a publishing network. */
export interface ReleaseObservation {
  release: string;
  site: string;
  previous: string | null;
  author: string;
  committedAt: number;
  schemaVersion: number;
  manifestFormat: string;
  digestAlgorithm: string;
  manifestDigest: string;
}

/**
 * Evidence about a release (`openweb-release-evidence/1`). `source` says HOW it was
 * obtained: "holochain-agent" = retrieved by a Holochain agent of the publishing network,
 * which only returns records that passed validation; "unverified" = anything else (a
 * gateway response, a pasted file) - never treated as a valid signed record.
 */
export interface ReleaseEvidence {
  protocol: typeof EVIDENCE_PROTOCOL;
  source: "holochain-agent" | "unverified";
  /** The publishing network the observer was part of. */
  network: { protocol: string; publishingDna: string };
  observedAt: number;
  release: ReleaseObservation;
  site: { site: string; author: string; createdAt: number } | null;
  /** The site's release history as visible to the observer (null = not retrieved). */
  history: { releases: ReleaseObservation[]; unavailable: number; truncated: boolean } | null;
}

export type EvidenceIssue = "EVIDENCE_MALFORMED" | "EVIDENCE_UNSUPPORTED";

function str(v: unknown, re: RegExp): v is string {
  return typeof v === "string" && re.test(v);
}
function time(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function parseObservation(v: unknown): ReleaseObservation | null {
  if (!isPlainObject(v)) return null;
  const k = ["release", "site", "previous", "author", "committedAt", "schemaVersion", "manifestFormat", "digestAlgorithm", "manifestDigest"];
  if (Object.keys(v).length !== k.length || !k.every((x) => Object.prototype.hasOwnProperty.call(v, x))) return null;
  const o = v as Record<string, unknown>;
  if (!str(o["release"], ACTION_HASH_B64) || !str(o["site"], ACTION_HASH_B64) || !str(o["author"], AGENT_KEY_B64)) return null;
  if (!(o["previous"] === null || str(o["previous"], ACTION_HASH_B64))) return null;
  if (!time(o["committedAt"]) || typeof o["schemaVersion"] !== "number" || !Number.isSafeInteger(o["schemaVersion"])) return null;
  if (typeof o["manifestFormat"] !== "string" || o["manifestFormat"].length > 64) return null;
  if (typeof o["digestAlgorithm"] !== "string" || o["digestAlgorithm"].length > 32) return null;
  if (!str(o["manifestDigest"], HEX64)) return null;
  return o as unknown as ReleaseObservation;
}

/** Strictly parse untrusted evidence (e.g. a gateway response). Unknown fields are refused. */
export function parseEvidence(input: unknown): { ok: true; evidence: ReleaseEvidence } | { ok: false; issue: EvidenceIssue } {
  const bad = { ok: false as const, issue: "EVIDENCE_MALFORMED" as const };
  if (!isPlainObject(input)) return bad;
  const keys = ["protocol", "source", "network", "observedAt", "release", "site", "history"];
  if (Object.keys(input).length !== keys.length || !keys.every((k) => Object.prototype.hasOwnProperty.call(input, k))) return bad;
  if (input["protocol"] !== EVIDENCE_PROTOCOL) return { ok: false, issue: "EVIDENCE_UNSUPPORTED" };
  if (input["source"] !== "holochain-agent" && input["source"] !== "unverified") return bad;
  const n = input["network"];
  if (!isPlainObject(n) || !keysExactly(n, ["protocol", "publishingDna"]) || typeof n["protocol"] !== "string" || n["protocol"].length > 64 || !str(n["publishingDna"], DNA_HASH_B64)) return bad;
  if (!time(input["observedAt"])) return bad;
  const release = parseObservation(input["release"]);
  if (release === null) return bad;
  const s = input["site"];
  let site: ReleaseEvidence["site"] = null;
  if (s !== null) {
    if (!isPlainObject(s) || !keysExactly(s, ["site", "author", "createdAt"]) || !str(s["site"], ACTION_HASH_B64) || !str(s["author"], AGENT_KEY_B64) || !time(s["createdAt"])) return bad;
    site = s as ReleaseEvidence["site"];
  }
  const h = input["history"];
  let history: ReleaseEvidence["history"] = null;
  if (h !== null) {
    if (!isPlainObject(h) || !keysExactly(h, ["releases", "unavailable", "truncated"])) return bad;
    const list = h["releases"];
    if (!Array.isArray(list) || list.length > VERIFY_LIMITS.maxHistory) return bad;
    const releases: ReleaseObservation[] = [];
    for (const r of list) {
      const o = parseObservation(r);
      if (o === null) return bad;
      releases.push(o);
    }
    if (!time(h["unavailable"]) || typeof h["truncated"] !== "boolean") return bad;
    history = { releases, unavailable: h["unavailable"], truncated: h["truncated"] };
  }
  return { ok: true, evidence: { protocol: EVIDENCE_PROTOCOL, source: input["source"], network: { protocol: n["protocol"], publishingDna: n["publishingDna"] as string }, observedAt: input["observedAt"], release, site, history } };
}

// ------------------------------------------------------------------ 3. report

/** What the verifier was told to expect (the verification context). */
export interface VerificationContext {
  /** Publishing network: the publishing cell DNA hash (protocol + network seed). Required. */
  publishingDna: string;
  /** Expected public website identity (PublishedSite action hash). */
  site?: string;
  /** Expected publisher (agent public key). */
  publisher?: string;
  /** Expected release (action hash). */
  release?: string;
  /** Expected manifest digest (hex). */
  digest?: string;
  /** "now" for freshness (milliseconds); defaults to Date.now(). */
  now?: number;
}

export type PropertyId =
  | "files-match-manifest"
  | "manifest-matches-release"
  | "valid-holochain-release"
  | "expected-website"
  | "expected-publisher"
  | "release-currency"
  | "conflicting-histories"
  | "evidence-sufficient"
  // Not implemented in Milestone 5 (always reported as such):
  | "domain-control"
  | "real-world-identity"
  | "organisation-identity"
  | "credential-status"
  | "revocation-status"
  | "website-safety";

export type PropertyStatus = "verified" | "failed" | "not-established" | "not-checked" | "not-implemented";

/** Reason codes: fixed vocabulary only (rendered via VERIFY_TEXT). */
export type ReasonCode =
  | "OK"
  | "FILES_NOT_SUPPLIED"
  | "FILE_PROBLEMS"
  | "DIGEST_MISMATCH"
  | "EXPECTED_DIGEST_MISMATCH"
  | "NO_FILE_DIGEST"
  | "UNVERIFIED_SOURCE"
  | "WRONG_NETWORK"
  | "UNSUPPORTED_PROTOCOL"
  | "UNSUPPORTED_RELEASE_FORMAT"
  | "WRONG_RELEASE"
  | "SITE_UNKNOWN"
  | "SITE_OWNER_DIFFERS"
  | "WRONG_WEBSITE"
  | "WRONG_PUBLISHER"
  | "NO_EXPECTATION"
  | "LATEST_KNOWN"
  | "HISTORICAL"
  | "CURRENCY_UNKNOWN"
  | "NONE_OBSERVED"
  | "CONFLICT_OBSERVED"
  | "HISTORY_INCOMPLETE"
  | "EVIDENCE_STALE"
  | "NOT_IMPLEMENTED";

export interface PropertyResult {
  id: PropertyId;
  status: PropertyStatus;
  reason: ReasonCode;
}

export type Conclusion =
  | "files-match-authorised-release"
  | "files-match-release-unknown-publisher"
  | "files-do-not-match"
  | "release-not-authorised"
  | "insufficient-evidence";

export interface VerificationReport {
  protocol: typeof VERIFICATION_PROTOCOL;
  conclusion: Conclusion;
  properties: PropertyResult[];
  /** Releases that superseded the verified one, as visible to the observer. */
  newerKnown: string[];
  fileIssues: FileIssue[];
}

const FUTURE: readonly PropertyId[] = ["domain-control", "real-world-identity", "organisation-identity", "credential-status", "revocation-status", "website-safety"];

/** Combine a file check and release evidence into per-property results. */
export function evaluate(ctx: VerificationContext, files: FileCheck | null, ev: ReleaseEvidence): VerificationReport {
  const p: PropertyResult[] = [];
  const set = (id: PropertyId, status: PropertyStatus, reason: ReasonCode): void => {
    p.push({ id, status, reason });
  };
  const r = ev.release;
  const now = ctx.now ?? Date.now();

  // 1. files
  if (files === null) set("files-match-manifest", "not-checked", "FILES_NOT_SUPPLIED");
  else set("files-match-manifest", files.ok ? "verified" : "failed", files.ok ? "OK" : "FILE_PROBLEMS");

  // 2. manifest digest = release digest (and = the expected digest, if one was given)
  if (files === null || files.manifestDigest === null) set("manifest-matches-release", "not-checked", files === null ? "FILES_NOT_SUPPLIED" : "NO_FILE_DIGEST");
  else if (files.manifestDigest !== r.manifestDigest) set("manifest-matches-release", "failed", "DIGEST_MISMATCH");
  else if (ctx.digest !== undefined && ctx.digest !== r.manifestDigest) set("manifest-matches-release", "failed", "EXPECTED_DIGEST_MISMATCH");
  else set("manifest-matches-release", "verified", "OK");

  // 3. valid Holochain release on the EXPECTED publishing network
  const supported = r.schemaVersion === SUPPORTED_RELEASE_SCHEMA && r.manifestFormat === SUPPORTED_MANIFEST_FORMAT && r.digestAlgorithm === SUPPORTED_DIGEST_ALGORITHM;
  if (ev.network.protocol !== PUBLISHING_PROTOCOL) set("valid-holochain-release", "failed", "UNSUPPORTED_PROTOCOL");
  else if (ev.network.publishingDna !== ctx.publishingDna) set("valid-holochain-release", "failed", "WRONG_NETWORK");
  else if (!supported) set("valid-holochain-release", "failed", "UNSUPPORTED_RELEASE_FORMAT");
  else if (ctx.release !== undefined && ctx.release !== r.release) set("valid-holochain-release", "failed", "WRONG_RELEASE");
  else if (ev.source !== "holochain-agent") set("valid-holochain-release", "not-established", "UNVERIFIED_SOURCE");
  else set("valid-holochain-release", "verified", "OK");

  // 4. expected public website identity (identity = site hash; owner = its author)
  if (ctx.site === undefined) set("expected-website", "not-checked", "NO_EXPECTATION");
  else if (r.site !== ctx.site) set("expected-website", "failed", "WRONG_WEBSITE");
  else if (ev.site === null) set("expected-website", "not-established", "SITE_UNKNOWN");
  else if (ev.site.site !== r.site || ev.site.author !== r.author) set("expected-website", "failed", "SITE_OWNER_DIFFERS");
  else set("expected-website", ev.source === "holochain-agent" ? "verified" : "not-established", ev.source === "holochain-agent" ? "OK" : "UNVERIFIED_SOURCE");

  // 5. expected cryptographic publisher (an agent key; NOT a real-world identity)
  if (ctx.publisher === undefined) set("expected-publisher", "not-checked", "NO_EXPECTATION");
  else if (r.author !== ctx.publisher) set("expected-publisher", "failed", "WRONG_PUBLISHER");
  else set("expected-publisher", ev.source === "holochain-agent" ? "verified" : "not-established", ev.source === "holochain-agent" ? "OK" : "UNVERIFIED_SOURCE");

  // 6 + 7. currency and conflicts, from the history VISIBLE to the observer
  const hist = ev.history;
  const newerKnown: string[] = [];
  let conflict = false;
  if (hist !== null) {
    const ofSite = hist.releases.filter((x) => x.site === r.site && x.author === r.author);
    const byPrev = new Map<string, number>();
    for (const x of ofSite) {
      const k = x.previous ?? "(first)";
      byPrev.set(k, (byPrev.get(k) ?? 0) + 1);
    }
    conflict = [...byPrev.values()].some((n) => n > 1);
    // Everything reachable forward from r (successors, transitively).
    const frontier = [r.release];
    const seen = new Set<string>();
    while (frontier.length > 0) {
      const cur = frontier.pop() as string;
      for (const x of ofSite) {
        if (x.previous === cur && !seen.has(x.release)) {
          seen.add(x.release);
          newerKnown.push(x.release);
          frontier.push(x.release);
        }
      }
    }
  }
  const complete = hist !== null && hist.unavailable === 0 && !hist.truncated;
  if (hist === null) set("release-currency", "not-established", "CURRENCY_UNKNOWN");
  else if (newerKnown.length > 0) set("release-currency", "verified", "HISTORICAL");
  else if (!complete) set("release-currency", "not-established", "HISTORY_INCOMPLETE");
  else set("release-currency", "verified", "LATEST_KNOWN");

  if (hist === null) set("conflicting-histories", "not-established", "HISTORY_INCOMPLETE");
  else if (conflict) set("conflicting-histories", "failed", "CONFLICT_OBSERVED");
  else set("conflicting-histories", complete ? "verified" : "not-established", complete ? "NONE_OBSERVED" : "HISTORY_INCOMPLETE");

  // 8. sufficiency of THIS evidence for THESE conclusions
  if (ev.source !== "holochain-agent") set("evidence-sufficient", "not-established", "UNVERIFIED_SOURCE");
  else if (ev.network.publishingDna !== ctx.publishingDna) set("evidence-sufficient", "failed", "WRONG_NETWORK");
  else if (now - ev.observedAt > VERIFY_LIMITS.maxEvidenceAgeMs || ev.observedAt > now + 60_000) set("evidence-sufficient", "not-established", "EVIDENCE_STALE");
  else if (!complete) set("evidence-sufficient", "not-established", "HISTORY_INCOMPLETE");
  else set("evidence-sufficient", "verified", "OK");

  for (const id of FUTURE) set(id, "not-implemented", "NOT_IMPLEMENTED");

  const st = (id: PropertyId): PropertyStatus => (p.find((x) => x.id === id) as PropertyResult).status;
  let conclusion: Conclusion;
  if (st("files-match-manifest") === "failed" || st("manifest-matches-release") === "failed") conclusion = "files-do-not-match";
  else if (["valid-holochain-release", "expected-website", "expected-publisher"].some((id) => st(id as PropertyId) === "failed")) conclusion = "release-not-authorised";
  else if (
    st("files-match-manifest") === "verified" &&
    st("manifest-matches-release") === "verified" &&
    st("valid-holochain-release") === "verified" &&
    st("expected-website") !== "not-established" &&
    st("expected-publisher") !== "not-established"
  )
    // "Authorised" only relative to an identity the person EXPECTED. A valid release by
    // a key nobody named is reported as such, never as the legitimate website.
    conclusion = st("expected-website") === "verified" || st("expected-publisher") === "verified" ? "files-match-authorised-release" : "files-match-release-unknown-publisher";
  else conclusion = "insufficient-evidence";
  return { protocol: VERIFICATION_PROTOCOL, conclusion, properties: p, newerKnown, fileIssues: files?.issues ?? [] };
}

// ------------------------------------------------------------------ 4. plain language

export const PROPERTY_TEXT: Readonly<Record<PropertyId, string>> = {
  "files-match-manifest": "Website files match their file list",
  "manifest-matches-release": "File list matches the release fingerprint",
  "valid-holochain-release": "Release is a valid signed record on the expected publishing network",
  "expected-website": "Release belongs to the expected public website",
  "expected-publisher": "Release was signed by the expected publisher key",
  "release-currency": "Latest release known to this verifier",
  "conflicting-histories": "Conflicting release histories",
  "evidence-sufficient": "Evidence is complete and current",
  "domain-control": "Domain ownership",
  "real-world-identity": "Real-world identity of the publisher",
  "organisation-identity": "Organisation identity",
  "credential-status": "Credential status",
  "revocation-status": "Key revocation or compromise notices",
  "website-safety": "Website safety",
};

export const REASON_TEXT: Readonly<Record<ReasonCode, string>> = {
  OK: "Confirmed.",
  FILES_NOT_SUPPLIED: "No website files were supplied.",
  FILE_PROBLEMS: "Some files are missing, altered or unexpected.",
  DIGEST_MISMATCH: "These files are not the ones this release describes.",
  EXPECTED_DIGEST_MISMATCH: "The release fingerprint is not the one you expected.",
  NO_FILE_DIGEST: "The files have no file list (openweb-manifest.json).",
  UNVERIFIED_SOURCE: "This information did not come from a Holochain agent of the publishing network, so its signature was not checked.",
  WRONG_NETWORK: "The release came from a different publishing network than expected.",
  UNSUPPORTED_PROTOCOL: "The release uses a publishing protocol this verifier does not support.",
  UNSUPPORTED_RELEASE_FORMAT: "The release uses a record or manifest version this verifier does not support.",
  WRONG_RELEASE: "This is not the release you asked to check.",
  SITE_UNKNOWN: "The public website record could not be retrieved.",
  SITE_OWNER_DIFFERS: "The public website and the release were created by different keys.",
  WRONG_WEBSITE: "The release belongs to a different public website.",
  WRONG_PUBLISHER: "The release was signed by a different publisher key.",
  NO_EXPECTATION: "Nothing was specified to compare against.",
  LATEST_KNOWN: "No newer release is known to this verifier. A newer one may exist elsewhere on the network.",
  HISTORICAL: "A newer release of this website exists: this is an older release.",
  CURRENCY_UNKNOWN: "The release history was not retrieved.",
  NONE_OBSERVED: "None observed in the history visible to this verifier.",
  CONFLICT_OBSERVED: "Two releases claim the same predecessor: the history is in conflict.",
  HISTORY_INCOMPLETE: "Part of the release history could not be retrieved.",
  EVIDENCE_STALE: "The evidence is too old to describe the current state.",
  NOT_IMPLEMENTED: "Not checked: OpenWeb Studio cannot verify this yet.",
};

export const CONCLUSION_TEXT: Readonly<Record<Conclusion, string>> = {
  "files-match-authorised-release": "Website files match the authorised release.",
  "files-match-release-unknown-publisher": "Website files match a signed release, but no expected website or publisher was given, so nothing shows whose website this is.",
  "files-do-not-match": "Website files do NOT match this release.",
  "release-not-authorised": "This release is not the expected publisher's release for this website.",
  "insufficient-evidence": "There is not enough evidence to confirm these website files.",
};

/** Always shown with any result: what a signed release does NOT mean. */
export const LIMITS_TEXT: readonly string[] = [
  "Publisher identity has not been independently verified.",
  "A matching release does not mean the website is safe, or that it belongs to any organisation.",
  "A verification badge shown on a web page proves nothing: anyone can copy it.",
];
