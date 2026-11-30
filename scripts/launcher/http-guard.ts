/**
 * Request admission rules for the development launcher (pure, unit-tested).
 *
 * - Host must be exactly `127.0.0.1:<port>`: defeats DNS rebinding, where a
 *   hostile domain resolves to 127.0.0.1 but the browser still sends its own
 *   name in Host.
 * - API requests must be POST, carry `Origin` exactly equal to the launcher's
 *   origin, use `Content-Type: application/json`, and (when the browser sends
 *   it) `Sec-Fetch-Site: same-origin`. The launcher never sends CORS headers,
 *   so other origins can neither read responses nor pass a preflight.
 * - Authentication is a Bearer token, never a cookie, so a browser never
 *   attaches it automatically (no ambient authority → no CSRF).
 */
import type { AppErrorCode } from "../../shared/app-errors.ts";

export interface RequestFacts {
  method: string | undefined;
  path: string;
  host: string | undefined;
  origin: string | undefined;
  contentType: string | undefined;
  secFetchSite: string | undefined;
}

export type Admission =
  | { allow: true; kind: "static" | "api" }
  | { allow: false; status: number; code: AppErrorCode };

export function launcherOrigin(port: number): string {
  return `http://127.0.0.1:${port}`;
}

export function admit(req: RequestFacts, port: number): Admission {
  if (req.host !== `127.0.0.1:${port}`) return { allow: false, status: 421, code: "ORIGIN_REJECTED" };

  if (req.path.startsWith("/api/")) {
    if (req.method !== "POST") return { allow: false, status: 405, code: "INVALID_INPUT" };
    if (req.origin !== launcherOrigin(port)) return { allow: false, status: 403, code: "ORIGIN_REJECTED" };
    if (req.secFetchSite !== undefined && req.secFetchSite !== "same-origin") {
      return { allow: false, status: 403, code: "ORIGIN_REJECTED" };
    }
    const ct = (req.contentType ?? "").split(";")[0]?.trim().toLowerCase();
    if (ct !== "application/json") return { allow: false, status: 415, code: "INVALID_INPUT" };
    return { allow: true, kind: "api" };
  }

  if (req.method !== "GET" && req.method !== "HEAD") return { allow: false, status: 405, code: "INVALID_INPUT" };
  // Static assets are public build output; Host check above still applies.
  return { allow: true, kind: "static" };
}

/** Parse `Authorization: Bearer <token>`; returns undefined for anything else. */
export function bearerToken(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header);
  return m?.[1];
}

/**
 * Resolve a URL path to a file in the static allowlist (a snapshot of the UI
 * build taken at startup). Anything else gets the SPA entry for extension-less
 * routes, or undefined (404). Never touches the filesystem with user input.
 */
export function resolveStatic(urlPath: string, files: ReadonlySet<string>): string | undefined {
  let p: string;
  try {
    p = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  } catch {
    return undefined;
  }
  if (p.includes("\0") || p.includes("\\") || p.split("/").some((seg) => seg === ".." || seg.startsWith("."))) return undefined;
  if (p === "/" || p === "") return "index.html";
  const rel = p.replace(/^\/+/, "");
  if (files.has(rel)) return rel;
  const last = rel.split("/").pop() ?? "";
  return last.includes(".") ? undefined : "index.html";
}
