/**
 * Milestone 6: independent verification of website files AS SERVED over HTTP
 * (`openweb-hosted-verification/1`, docs/hosting/hosted-content-verification.md).
 *
 * The expected manifest digest comes from release evidence retrieved by a Holochain agent
 * of the publishing network, never from the host. A result describes only what THIS
 * verifier received from THIS origin at THIS time.
 *
 * Network safety (M6 scope): only explicitly allow-listed, project-owned test origins on
 * loopback or a private lab bridge are fetched; redirects are never followed; every
 * response is size- and time-bounded; nothing the host sends is echoed into messages.
 */
import { isIP } from "node:net";
import {
  MANIFEST_PATH,
  VERIFY_LIMITS,
  evaluate,
  sha256HexOf,
  verifyWebsiteFiles,
  type ReleaseEvidence,
  type VerificationContext,
  type VerificationReport,
} from "../../shared/release-verify.ts";
import { checkZipPath } from "../../shared/zip.ts";

export const HOSTED_PROTOCOL = "openweb-hosted-verification/1" as const;

export const HOSTED_LIMITS = {
  timeoutMs: 5_000,
  maxResponseBytes: 2 * 1024 * 1024,
  maxTotalBytes: VERIFY_LIMITS.maxTotalBytes,
  maxFiles: 1000,
} as const;

/** The hosting statuses of docs/hosting/hosted-content-verification.md §3. */
export type HostedStatus =
  | "hosted-content-verified"
  | "older-release-hosted"
  | "hosted-content-mismatch"
  | "host-unreachable"
  | "verification-unavailable";

export type HostIssueCode =
  | "DESTINATION_REFUSED"
  | "UNREACHABLE"
  | "TIMEOUT"
  | "HTTP_STATUS"
  | "REDIRECT"
  | "CROSS_ORIGIN_REDIRECT"
  | "RESPONSE_TOO_LARGE"
  | "WRONG_CONTENT_TYPE"
  | "ROOT_DIFFERS_FROM_INDEX"
  | "MANIFEST_UNREADABLE"
  | "DIRECTORY_LISTING"
  | "MISSING_NOT_404";

export interface HostIssue {
  code: HostIssueCode;
  path?: string;
}

export interface ServedResponse {
  path: string;
  status: number;
  bytes: number;
  sha256: string | null;
  contentType: string | null;
  contentEncoding: string | null;
  cacheControl: string | null;
}

export interface HostedReport {
  protocol: typeof HOSTED_PROTOCOL;
  origin: string;
  observedAt: number;
  status: HostedStatus;
  /** The M5 release verification of the files as served (null if they could not be fetched). */
  release: VerificationReport | null;
  responses: ServedResponse[];
  hostIssues: HostIssue[];
}

export const HOSTED_STATUS_TEXT: Readonly<Record<HostedStatus, string>> = {
  "hosted-content-verified": "Hosted content verified: the files this host served match the authorised release.",
  "older-release-hosted": "Older release hosted: the files match an authorised release, but a newer release of this website is known.",
  "hosted-content-mismatch": "Hosted content mismatch: what this host served is not the authorised release.",
  "host-unreachable": "Host unreachable: the website could not be retrieved from this address.",
  "verification-unavailable": "Verification unavailable: there is not enough release evidence to check what this host serves.",
};

export const HOSTED_LIMITS_TEXT: readonly string[] = [
  "This result applies only to the content this verifier received from this address at the time shown.",
  "It does not show that the website will stay available, or that every visitor receives the same content.",
  "It does not verify who controls the domain or address, or the publisher's real-world identity.",
  "A copy of a website's exact files on another address also matches the release: check the address you expect.",
];

const EXPECTED_TYPE: Readonly<Record<string, string>> = {
  html: "text/html",
  css: "text/css",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** Hosts allowed as M6 test destinations: loopback, localhost, private lab bridges. */
export function isProjectTestHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1") return true;
  if (isIP(h) !== 4) return false;
  const [a, b] = h.split(".").map(Number) as [number, number];
  return a === 127 || (a === 172 && b >= 16 && b <= 31);
}

/** Normalise an origin string; null unless it is a bare http(s) origin. */
export function parseOrigin(s: string): string | null {
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username !== "" || u.password !== "" || (u.pathname !== "/" && u.pathname !== "") || u.search !== "" || u.hash !== "") return null;
  return u.origin;
}

function mediaType(ct: string | null): string | null {
  return ct === null ? null : (ct.split(";")[0] as string).trim().toLowerCase();
}

function urlFor(origin: string, p: string): string {
  return `${origin}/${p.split("/").map(encodeURIComponent).join("/")}`;
}

type Fetched = { ok: true; status: number; body: Uint8Array; headers: Headers; location: string | null } | { ok: false; issue: HostIssueCode };

async function fetchBounded(fetchImpl: typeof fetch, url: string, timeoutMs: number, maxBytes: number): Promise<Fetched> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "cache-control": "no-cache", pragma: "no-cache", "accept-encoding": "identity" },
    });
  } catch (e) {
    return { ok: false, issue: e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "TIMEOUT" : "UNREACHABLE" };
  }
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    return { ok: false, issue: "RESPONSE_TOO_LARGE" };
  }
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    if (res.body !== null) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false, issue: "RESPONSE_TOO_LARGE" };
        }
        chunks.push(value);
      }
    }
  } catch (e) {
    return { ok: false, issue: e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "TIMEOUT" : "UNREACHABLE" };
  }
  const body = new Uint8Array(n);
  let off = 0;
  for (const c of chunks) {
    body.set(c, off);
    off += c.length;
  }
  return { ok: true, status: res.status, body, headers: res.headers, location: res.headers.get("location") };
}

export interface HostedVerifyInput {
  origin: string;
  /** Exact origins the operator configured for this run (M6: project-owned test hosts only). */
  allowedOrigins: readonly string[];
  evidence: ReleaseEvidence;
  context: VerificationContext;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

/** Fetch a hosted website like a visitor's browser would, and verify it against the release. */
export async function verifyHostedWebsite(input: HostedVerifyInput): Promise<HostedReport> {
  const now = input.now ?? Date.now;
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? HOSTED_LIMITS.timeoutMs;
  const origin = parseOrigin(input.origin);
  const allowed = input.allowedOrigins.map(parseOrigin);
  const base = { protocol: HOSTED_PROTOCOL, origin: origin ?? "(refused)", release: null, responses: [] as ServedResponse[] };
  if (origin === null || !allowed.includes(origin) || !isProjectTestHost(new URL(origin).hostname)) {
    return { ...base, observedAt: now(), status: "host-unreachable", hostIssues: [{ code: "DESTINATION_REFUSED" }] };
  }
  const hostIssues: HostIssue[] = [];
  const responses: ServedResponse[] = [];
  let total = 0;

  const get = async (p: string, expectFile: boolean): Promise<Uint8Array | null> => {
    const url = p === "" ? `${origin}/` : urlFor(origin, p);
    const r = await fetchBounded(fetchImpl, url, timeoutMs, HOSTED_LIMITS.maxResponseBytes);
    const shown = p === "" ? "/" : p;
    if (!r.ok) {
      hostIssues.push({ code: r.issue, path: shown });
      return null;
    }
    total += r.body.length;
    const ct = r.headers.get("content-type");
    responses.push({
      path: shown,
      status: r.status,
      bytes: r.body.length,
      sha256: r.status === 200 ? await sha256HexOf(r.body) : null,
      contentType: ct === null ? null : ct.slice(0, 100),
      contentEncoding: r.headers.get("content-encoding")?.slice(0, 40) ?? null,
      cacheControl: r.headers.get("cache-control")?.slice(0, 100) ?? null,
    });
    if (r.status >= 300 && r.status < 400) {
      let cross = true;
      try {
        cross = r.location === null || new URL(r.location, url).origin !== origin;
      } catch {
        /* unparsable location: treat as cross-origin */
      }
      hostIssues.push({ code: cross ? "CROSS_ORIGIN_REDIRECT" : "REDIRECT", path: shown });
      return null;
    }
    if (r.status !== 200) {
      if (expectFile) hostIssues.push({ code: "HTTP_STATUS", path: shown });
      return null;
    }
    const ext = p === "" ? "html" : (/\.([a-z]+)$/.exec(p)?.[1] ?? "");
    const want = EXPECTED_TYPE[ext];
    if (want !== undefined && mediaType(ct) !== want) hostIssues.push({ code: "WRONG_CONTENT_TYPE", path: shown });
    return r.body;
  };

  const root = await get("", true);
  const manifest = await get(MANIFEST_PATH, true);
  const observedAt = now();
  if (root === null && manifest === null && hostIssues.every((i) => i.code === "UNREACHABLE" || i.code === "TIMEOUT")) {
    return { ...base, origin, observedAt, status: "host-unreachable", responses, hostIssues };
  }
  const files = new Map<string, Uint8Array>();
  if (manifest !== null) {
    files.set(MANIFEST_PATH, manifest);
    let listed: string[] = [];
    try {
      const m = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifest)) as { files?: { path?: unknown }[] };
      listed = (m.files ?? []).map((f) => f.path).filter((x): x is string => typeof x === "string" && checkZipPath(x) && x !== MANIFEST_PATH);
    } catch {
      hostIssues.push({ code: "MANIFEST_UNREADABLE" });
    }
    for (const p of listed.slice(0, HOSTED_LIMITS.maxFiles)) {
      if (total > HOSTED_LIMITS.maxTotalBytes) {
        hostIssues.push({ code: "RESPONSE_TOO_LARGE" });
        break;
      }
      const b = await get(p, true);
      if (b !== null) files.set(p, b);
    }
  }
  const index = files.get("index.html");
  if (root !== null && (index === undefined || Buffer.compare(Buffer.from(root), Buffer.from(index)) !== 0)) {
    hostIssues.push({ code: "ROOT_DIFFERS_FROM_INDEX", path: "/" });
  }
  // Hygiene probes: no directory listing, and a missing file must really be missing.
  const listing = await fetchBounded(fetchImpl, `${origin}/assets/`, timeoutMs, 64 * 1024);
  if (listing.ok && listing.status === 200) hostIssues.push({ code: "DIRECTORY_LISTING", path: "assets/" });
  const missing = await fetchBounded(fetchImpl, `${origin}/openweb-${Math.random().toString(36).slice(2)}-missing.html`, timeoutMs, 64 * 1024);
  if (missing.ok && missing.status !== 404) hostIssues.push({ code: "MISSING_NOT_404" });

  const check = await verifyWebsiteFiles(files);
  const release = evaluate({ ...input.context, now: observedAt }, check, input.evidence);
  const prop = (id: string) => release.properties.find((p) => p.id === id);
  let status: HostedStatus;
  if (release.conclusion === "files-do-not-match" || release.conclusion === "release-not-authorised" || hostIssues.length > 0) status = "hosted-content-mismatch";
  else if (release.conclusion !== "files-match-authorised-release") status = "verification-unavailable";
  else if (prop("release-currency")?.reason === "HISTORICAL") status = "older-release-hosted";
  else status = "hosted-content-verified";
  return { protocol: HOSTED_PROTOCOL, origin, observedAt, status, release, responses, hostIssues };
}
