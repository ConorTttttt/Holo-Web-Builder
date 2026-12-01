/**
 * Milestone 6: the independent static web server (Caddy) for verified OpenWeb releases
 * (docs/hosting/container-deployment.md, docs/security/hosting.md).
 *
 * One JSON config, used both by a project-owned host process (pinned nixpkgs Caddy from
 * the dev shell, never the system service) and by the OCI image (flake output
 * `static-host-image`). Properties:
 * - admin API DISABLED and config never persisted; no automatic HTTPS / ACME;
 * - one listener per website, serving ONLY <sites>/<label>/active (read-only);
 * - GET/HEAD only; no directory listing; hidden paths 404; missing files 404;
 * - security headers suited to the export (no scripts, nothing from other origins);
 * - HTML/CSS/manifest revalidate on every load; content-addressed assets are immutable;
 * - a separate loopback-only health listener.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SITE_LABEL } from "./release-store.ts";
import { spawnManaged, stopManaged, waitForTcp, type ManagedProcess } from "../lib/dev-runtime.ts";

export interface SiteListener {
  label: string;
  /** host:port to listen on (host mode: 127.0.0.1:<port>; container: :8080, :8082, ...). */
  listen: string;
}

/** CSP for openweb-static-site/1: own stylesheet and images only; no scripts at all. */
export const SITE_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": SITE_CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
};

export function caddyConfig(opts: { sitesRoot: string; sites: readonly SiteListener[]; health: string; logLevel?: "INFO" | "WARN" | "ERROR" }): object {
  const servers: Record<string, object> = {};
  for (const s of opts.sites) {
    if (!SITE_LABEL.test(s.label)) throw new Error("invalid site label");
    const set = Object.fromEntries(Object.entries(SECURITY_HEADERS).map(([k, v]) => [k, [v]]));
    servers[`site-${s.label}`] = {
      listen: [s.listen],
      automatic_https: { disable: true },
      routes: [
        { match: [{ not: [{ method: ["GET", "HEAD"] }] }], handle: [{ handler: "static_response", status_code: 405, headers: { Allow: ["GET, HEAD"] } }], terminal: true },
        // Hidden paths (".git", ".env", ".active.*") are never served, even if present.
        { match: [{ path_regexp: { pattern: "(^|/)\\." } }], handle: [{ handler: "static_response", status_code: 404 }], terminal: true },
        { handle: [{ handler: "headers", response: { set } }] },
        { match: [{ path: ["/assets/*"] }], handle: [{ handler: "headers", response: { set: { "Cache-Control": ["public, max-age=31536000, immutable"] } } }] },
        { match: [{ not: [{ path: ["/assets/*"] }] }], handle: [{ handler: "headers", response: { set: { "Cache-Control": ["no-cache"] } } }] },
        // No `hide`: Caddy applies it to components of the FILESYSTEM path, so ".*" would hide
        // a whole site stored under a dot-directory (found in the M6 lab: `.dev/…`). Hidden
        // REQUEST paths are refused by the route above; packages never contain hidden files.
        { handle: [{ handler: "file_server", root: path.posix.join(opts.sitesRoot, s.label, "active"), index_names: ["index.html"] }], terminal: true },
      ],
      // No access log: visitor addresses are not collected (privacy; docs/security/hosting.md).
    };
  }
  servers["health"] = { listen: [opts.health], automatic_https: { disable: true }, routes: [{ handle: [{ handler: "static_response", status_code: 200, body: "ok" }] }] };
  return {
    admin: { disabled: true, config: { persist: false } },
    logging: { logs: { default: { level: opts.logLevel ?? "WARN" } } },
    apps: { http: { servers } },
  };
}

export function writeCaddyConfig(file: string, config: object): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(config, null, 2) + "\n", { mode: 0o644 });
}

/** Version of the `caddy` on PATH (inside `nix develop`: the pinned nixpkgs build). */
export function caddyVersion(): Promise<string> {
  return new Promise((resolve, reject) => {
    const c = spawn("caddy", ["version"], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    c.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    c.on("error", reject);
    c.on("exit", () => resolve(out.trim()));
  });
}

/**
 * Run a project-owned Caddy process on loopback. HOME/XDG point into `runDir`, so it never
 * reads or writes the user's or the system Caddy's state.
 */
export async function startCaddy(runDir: string, config: object, ports: number[]): Promise<ManagedProcess> {
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  const cfg = path.join(runDir, "caddy.json");
  writeCaddyConfig(cfg, config);
  const env = { HOME: runDir, XDG_DATA_HOME: path.join(runDir, "data"), XDG_CONFIG_HOME: path.join(runDir, "config") };
  const p = spawnManagedEnv("caddy", ["run", "--config", cfg], path.join(runDir, "caddy.log"), env);
  for (const port of ports) await waitForTcp(port, 15_000);
  return p;
}

function spawnManagedEnv(cmd: string, args: string[], log: string, env: Record<string, string>): ManagedProcess {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    saved[k] = process.env[k];
    process.env[k] = env[k];
  }
  try {
    return spawnManaged("caddy", cmd, args, log);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

export { stopManaged };
