/**
 * Milestone 6: deployment-package inspection and the deployment authorisation policy.
 *
 * A deployment package is an UNTRUSTED `-website.zip` (docs/formats/static-website.md).
 * It carries no identity: the expected publishing network, public website, publisher and
 * release come from the host operator's own verification context, and the release
 * evidence comes from the host's OWN publishing peer (docs/hosting/deployment-protocol.md).
 *
 * Nothing here touches the filesystem. Package bytes are only read in memory with the
 * strict ZIP reader (shared/zip.ts); file bytes are never rewritten.
 */
import { sniffImage } from "../../shared/image-sniff.ts";
import {
  MANIFEST_PATH,
  VERIFY_LIMITS,
  evaluate,
  sha256HexOf,
  verifyWebsiteFiles,
  type FileCheck,
  type FileIssue,
  type PropertyId,
  type ReleaseEvidence,
  type VerificationReport,
} from "../../shared/release-verify.ts";
import { extractZipEntry, readZipDirectory, type ZipIssue } from "../../shared/zip.ts";

/** The static-website format's own limit is 5 MiB of files; allow ZIP overhead on top. */
export const PACKAGE_LIMITS = {
  maxArchiveBytes: 6 * 1024 * 1024,
  maxFiles: 200,
  maxTotalBytes: 5 * 1024 * 1024,
} as const;

/** The only paths an `openweb-static-site/1` package may contain. */
const ASSET_PATH = /^assets\/([0-9a-f]{64})\.(png|jpg|webp|gif)$/;
const EXT_MIME: Readonly<Record<string, string>> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const PROJECT_BACKUP_MARKERS = ["project.json", "manifest.json"];

export type PackageIssueCode =
  | "ARCHIVE_TOO_LARGE"
  | "ARCHIVE_INVALID"
  | "DUPLICATE_PATH"
  | "SYMLINK"
  | "UNSAFE_PATH"
  | "DECOMPRESSION_LIMIT"
  | "EDITABLE_PROJECT"
  | "UNSUPPORTED_FILE"
  | "ASSET_NAME_MISMATCH"
  | "IMAGE_TYPE_MISMATCH"
  | "TEXT_NOT_UTF8"
  | "INDEX_MISSING"
  | FileIssue["code"];

export interface PackageIssue {
  code: PackageIssueCode;
  path?: string;
}

export interface InspectedPackage {
  /** True only when the package is a well-formed, self-consistent openweb-static-site/1 website. */
  ok: boolean;
  /** SHA-256 of openweb-manifest.json as supplied (the release fingerprint), if present. */
  manifestDigest: string | null;
  /** Verified file bytes by path (manifest included). Empty unless ok. */
  files: Map<string, Uint8Array>;
  fileCheck: FileCheck | null;
  issues: PackageIssue[];
  totalBytes: number;
}

function zipIssue(i: ZipIssue): PackageIssueCode {
  switch (i) {
    case "TOO_LARGE":
    case "TOO_MANY_ENTRIES":
      return "ARCHIVE_TOO_LARGE";
    case "DUPLICATE_PATH":
    case "SYMLINK":
    case "UNSAFE_PATH":
    case "DECOMPRESSION_LIMIT":
      return i;
    default:
      return "ARCHIVE_INVALID";
  }
}

const fail = (issues: PackageIssue[], totalBytes = 0, digest: string | null = null): InspectedPackage => ({
  ok: false,
  manifestDigest: digest,
  files: new Map(),
  fileCheck: null,
  issues,
  totalBytes,
});

/**
 * Inspect an untrusted website package entirely in memory.
 * 1. strict ZIP structure (no traversal, absolute paths, duplicates, symlinks, bombs);
 * 2. the exact openweb-static-site/1 layout (no hidden, executable or other files);
 * 3. the canonical manifest and every listed file (shared/release-verify.ts);
 * 4. content-addressed asset names and sniffed image types.
 */
export async function inspectPackage(bytes: Uint8Array): Promise<InspectedPackage> {
  if (bytes.length > PACKAGE_LIMITS.maxArchiveBytes) return fail([{ code: "ARCHIVE_TOO_LARGE" }]);
  const dir = readZipDirectory(bytes, {
    maxArchiveBytes: PACKAGE_LIMITS.maxArchiveBytes,
    maxEntries: PACKAGE_LIMITS.maxFiles + 1,
    maxEntryBytes: PACKAGE_LIMITS.maxTotalBytes,
    maxTotalBytes: PACKAGE_LIMITS.maxTotalBytes,
    maxRatio: 200,
  });
  if (!dir.ok) return fail([{ code: zipIssue(dir.issue), ...(dir.path !== undefined ? { path: dir.path.slice(0, 200) } : {}) }]);
  const names = dir.entries.filter((e) => !e.directory).map((e) => e.path);
  if (PROJECT_BACKUP_MARKERS.some((m) => names.includes(m))) return fail([{ code: "EDITABLE_PROJECT" }]);
  const layout: PackageIssue[] = [];
  for (const n of names) {
    if (n === "index.html" || n === "styles.css" || n === MANIFEST_PATH || ASSET_PATH.test(n)) continue;
    layout.push({ code: "UNSUPPORTED_FILE", path: n.slice(0, 200) });
  }
  for (const e of dir.entries) if (e.directory && e.path !== "assets/") layout.push({ code: "UNSUPPORTED_FILE", path: e.path.slice(0, 200) });
  if (layout.length > 0) return fail(layout);

  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const e of dir.entries) {
    if (e.directory) continue;
    const r = await extractZipEntry(bytes, e, PACKAGE_LIMITS.maxTotalBytes);
    if (!r.ok) return fail([{ code: zipIssue(r.issue), path: e.path }]);
    total += r.data.length;
    if (total > PACKAGE_LIMITS.maxTotalBytes) return fail([{ code: "ARCHIVE_TOO_LARGE" }]);
    files.set(e.path, r.data);
  }
  const check = await verifyWebsiteFiles(files);
  const issues: PackageIssue[] = check.issues.map((i) => ({ ...i }));
  if (!files.has("index.html")) issues.push({ code: "INDEX_MISSING" });
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  for (const p of ["index.html", "styles.css"]) {
    const d = files.get(p);
    if (d === undefined) continue;
    try {
      utf8.decode(d);
    } catch {
      issues.push({ code: "TEXT_NOT_UTF8", path: p });
    }
  }
  for (const [p, d] of files) {
    const m = ASSET_PATH.exec(p);
    if (m === null) continue;
    if ((await sha256HexOf(d)) !== m[1]) issues.push({ code: "ASSET_NAME_MISMATCH", path: p });
    const s = sniffImage(d);
    if (!s.ok || s.info.mime !== EXT_MIME[m[2] as string]) issues.push({ code: "IMAGE_TYPE_MISMATCH", path: p });
  }
  const ok = check.ok && issues.length === 0;
  return { ok, manifestDigest: check.manifestDigest, files: ok ? files : new Map(), fileCheck: check, issues, totalBytes: total };
}

// ------------------------------------------------------------------ authorisation

/** What the host operator expects, established independently of the package. */
export interface DeployExpectation {
  publishingDna: string;
  site: string;
  publisher: string;
  release: string;
}

export type DeployRefusal =
  | "PACKAGE_INVALID"
  | "EVIDENCE_NOT_FROM_HOST_PEER"
  | "EVIDENCE_STALE"
  | "WRONG_NETWORK"
  | "WRONG_RELEASE"
  | "WRONG_WEBSITE"
  | "WRONG_PUBLISHER"
  | "FILES_DO_NOT_MATCH_RELEASE"
  | "HISTORICAL_RELEASE"
  | "UNSUPPORTED_RELEASE"
  | "NOT_AUTHORISED";

export type Authorisation =
  | { ok: true; report: VerificationReport; historical: boolean }
  | { ok: false; refusal: DeployRefusal; report: VerificationReport | null; issues: PackageIssue[] };

/**
 * Deployment policy. The package may be deployed ONLY if:
 * - it is a valid openweb-static-site/1 package (inspectPackage);
 * - the evidence was retrieved by a Holochain agent of the expected publishing network
 *   (the host's own peer) within VERIFY_LIMITS.maxEvidenceAgeMs;
 * - that release is the expected release, of the expected public website, signed by the
 *   expected publisher, and its fingerprint is the package's manifest digest.
 * An older (superseded) release is refused unless `allowHistorical` (explicit operator
 * choice; rollback of an already deployed release does not go through here).
 */
export function authoriseDeployment(
  pkg: InspectedPackage,
  evidence: ReleaseEvidence,
  exp: DeployExpectation,
  opts: { now?: number; allowHistorical?: boolean } = {},
): Authorisation {
  if (!pkg.ok || pkg.fileCheck === null) return { ok: false, refusal: "PACKAGE_INVALID", report: null, issues: pkg.issues };
  const now = opts.now ?? Date.now();
  const report = evaluate({ ...exp, now }, pkg.fileCheck, evidence);
  const st = (id: PropertyId) => report.properties.find((p) => p.id === id);
  const refuse = (refusal: DeployRefusal): Authorisation => ({ ok: false, refusal, report, issues: [] });
  if (evidence.source !== "holochain-agent") return refuse("EVIDENCE_NOT_FROM_HOST_PEER");
  if (now - evidence.observedAt > VERIFY_LIMITS.maxEvidenceAgeMs || evidence.observedAt > now + 60_000) return refuse("EVIDENCE_STALE");
  const valid = st("valid-holochain-release");
  if (valid?.reason === "WRONG_NETWORK") return refuse("WRONG_NETWORK");
  if (valid?.reason === "WRONG_RELEASE") return refuse("WRONG_RELEASE");
  if (valid?.status !== "verified") return refuse("UNSUPPORTED_RELEASE");
  if (st("manifest-matches-release")?.status !== "verified") return refuse("FILES_DO_NOT_MATCH_RELEASE");
  const web = st("expected-website");
  if (web?.status !== "verified") return refuse(web?.reason === "WRONG_WEBSITE" || web?.reason === "SITE_OWNER_DIFFERS" ? "WRONG_WEBSITE" : "NOT_AUTHORISED");
  if (st("expected-publisher")?.status !== "verified") return refuse("WRONG_PUBLISHER");
  if (report.conclusion !== "files-match-authorised-release") return refuse("NOT_AUTHORISED");
  const historical = st("release-currency")?.reason === "HISTORICAL";
  if (historical && opts.allowHistorical !== true) return refuse("HISTORICAL_RELEASE");
  return { ok: true, report, historical };
}
