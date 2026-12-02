/**
 * OpenWeb Studio DEVELOPMENT LAUNCHER: development only, not the production
 * desktop security architecture (docs/security/dev-launcher.md, ADR 0007).
 *
 * Serves the built UI and a small JSON API on 127.0.0.1 only, and owns a
 * project-owned Holochain conductor with persistent data in .dev/launcher/.
 *
 * Usage: node scripts/launcher/main.ts [--port N] [--state-dir .dev/<dir>] [--site-import]
 *   --site-import: offer website import (IMP-1A, Linux only). It stays unavailable unless every
 *   isolation control passes its self-test (docs/importing/execution-boundary.md).
 *   Default state dir: .dev/dna-<DNA hash prefix>/ (one directory per DNA, so a
 *   DNA change never reuses or resets older data; docs/database-transition.md).
 *   Prints a single-use launch link (valid 120 s) to this terminal.
 *   Press Enter for a new link. Ctrl+C stops everything and revokes signing.
 *
 * Machine-readable stdout lines (for tests): LAUNCHER_LISTENING <origin>,
 * LAUNCH_URL <url>, CONDUCTOR_READY, CONDUCTOR_FAILED <code>, SITE_IMPORT available|unavailable <reason>.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { appError, classifyError, formatForLog, type AppError } from "../../shared/app-errors.ts";
import { SECURITY_HEADERS } from "../../shared/csp.ts";
import {
  API_PATHS,
  TOKEN_PATTERN,
  maxBodyBytes,
  type ApiResponse,
  type LauncherStatus,
  type SessionResponse,
} from "../../shared/launcher-api.ts";
import { dnaHashOf, isLabBridgeAddress, onShutdown } from "../lib/dev-runtime.ts";
import { admit, bearerToken, launcherOrigin, resolveStatic } from "./http-guard.ts";
import { ALLOWED_FUNCTIONS, DnaMismatchError, HolochainRuntime } from "./holochain-runtime.ts";
import { httpStatusFor, isPersistencePath, PERSISTENCE_HANDLERS } from "./persistence.ts";
import { ConfirmationStore, isPublishingPath, PUBLISHING_HANDLERS } from "./publishing.ts";
import { SESSION_IDLE_MS, SessionStore } from "./sessions.ts";
import { importCancel, importRun } from "./import/endpoints.ts";
import { cancelAnyImport, probeIsolation } from "./import/host.ts";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const UI_DIST = path.join(ROOT, "ui", "dist");
const HAPP = path.join(ROOT, "workdir", "openweb_studio.happ");
const DNA = path.join(ROOT, "dnas", "site_builder", "workdir", "site_builder.dna");
const PUB_HAPP = path.join(ROOT, "workdir", "publishing", "openweb_publishing.happ");
const PUB_DNA = path.join(ROOT, "dnas", "publishing", "workdir", "openweb_publishing.dna");
const DEV_DIR = path.join(ROOT, ".dev");

/**
 * --state-dir <dir>: must resolve inside .dev/ (tests use short, isolated dirs).
 * Default: one directory per DNA. Milestone 2 used .dev/launcher for the old DNA;
 * it is never opened, changed or deleted by this launcher.
 */
function parseStateDir(argv: string[], dnaHash: string): string {
  const i = argv.indexOf("--state-dir");
  if (i === -1) return path.join(DEV_DIR, `dna-${dnaHash.slice(5, 17)}`);
  const dir = path.resolve(ROOT, argv[i + 1] ?? "");
  if (!dir.startsWith(DEV_DIR + path.sep)) throw new Error("--state-dir must be inside .dev/");
  return dir;
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Publishing options (Milestone 5). Defaults: enabled, on a PRIVATE local-only network
 * seed (no other agent is ever reached). `--publishing-network <seed>` joins an explicitly
 * configured synthetic TEST network ("openweb-publishing-test-<32 hex>") and
 * `--bootstrap-url` uses a project-owned loopback bootstrap shared by several launchers.
 * Public bootstrap/relay services are refused.
 */
function parsePublishing(argv: string[]): { mode: "enabled" | "disabled"; testNetworkSeed?: string; bootstrapUrl?: string; labBridge?: boolean } {
  const val = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
  };
  const mode = val("--publishing");
  if (mode !== undefined && mode !== "enabled" && mode !== "disabled") throw new Error("--publishing must be enabled or disabled");
  const seed = val("--publishing-network");
  if (seed !== undefined && !/^openweb-publishing-test-[0-9a-f]{32}$/.test(seed)) throw new Error("--publishing-network must be openweb-publishing-test-<32 hex> (synthetic test networks only)");
  const boot = val("--bootstrap-url");
  if (boot !== undefined) {
    let u: URL;
    try {
      u = new URL(boot);
    } catch {
      throw new Error("--bootstrap-url must be a loopback http URL");
    }
    // Milestone 6 hosting lab only: `--lab-bridge` also accepts the gateway of a local Docker
    // lab bridge (isLabBridgeAddress), and only together with a synthetic test network.
    const lab = argv.includes("--lab-bridge") && seed !== undefined && isLabBridgeAddress(u.hostname);
    if (u.protocol !== "http:" || (u.hostname !== "127.0.0.1" && !lab) || u.pathname !== "/" || u.search !== "" || u.username !== "") throw new Error("--bootstrap-url must be a loopback http URL (or a local lab bridge with --lab-bridge and --publishing-network)");
  }
  const labBridge = boot !== undefined && new URL(boot).hostname !== "127.0.0.1";
  return { mode: mode === "disabled" ? "disabled" : "enabled", ...(seed !== undefined ? { testNetworkSeed: seed } : {}), ...(boot !== undefined ? { bootstrapUrl: boot.replace(/\/$/, "") } : {}), ...(labBridge ? { labBridge: true } : {}) };
}

function parsePort(argv: string[]): number {
  const i = argv.indexOf("--port");
  if (i === -1) return 0;
  const n = Number.parseInt(argv[i + 1] ?? "", 10);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error("--port must be 1024..65535");
  return n;
}

/** Snapshot the UI build so the server never maps request paths onto the filesystem. */
function snapshotDist(): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      const abs = path.join(dir, name);
      const r = rel === "" ? name : `${rel}/${name}`;
      if (statSync(abs).isDirectory()) walk(abs, r);
      else if (path.extname(name) in CONTENT_TYPES) out.add(r);
    }
  };
  walk(UI_DIST, "");
  return out;
}

async function main(): Promise<void> {
  if (!existsSync(path.join(UI_DIST, "index.html"))) throw new Error("ui/dist is missing: run `npm run build --workspace ui`");
  if (!existsSync(HAPP) || !existsSync(DNA)) throw new Error("workdir/openweb_studio.happ is missing: run `npm run build:happ`");
  if (!existsSync(PUB_HAPP) || !existsSync(PUB_DNA)) throw new Error("workdir/publishing/openweb_publishing.happ is missing: run `npm run build:happ`");
  const dnaHash = dnaHashOf(DNA);
  const pubDnaHash = dnaHashOf(PUB_DNA);
  const pubOpts = parsePublishing(process.argv);
  const STATE_DIR = parseStateDir(process.argv, dnaHash);
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const logFile = path.join(STATE_DIR, "launcher.log");
  /** Safe log: fixed phrases and formatForLog() output only. Never secrets or raw errors. */
  const log = (line: string): void => {
    const l = `${new Date().toISOString()} ${line}`;
    appendFileSync(logFile, l + "\n", { mode: 0o600 });
    console.log(`[launcher] ${line}`);
  };

  const files = snapshotDist();
  const sessions = new SessionStore();
  const runtime = new HolochainRuntime({ dir: STATE_DIR, happ: HAPP, dnaHash, log, publishing: { ...pubOpts, happ: PUB_HAPP, dnaHash: pubDnaHash } });
  const confirmations = new ConfirmationStore();
  // Website import: fail closed. Probed once; never falls back to an unsandboxed process.
  const isolation = await probeIsolation(process.argv.includes("--site-import"));
  log(`application data format (DNA) ${dnaHash}; data directory ${path.relative(ROOT, STATE_DIR)}`);
  if (existsSync(path.join(DEV_DIR, "launcher")) && path.join(DEV_DIR, "launcher") !== STATE_DIR) {
    log("note: .dev/launcher holds Milestone 2 development data for the previous DNA; it is preserved and not used");
  }
  let port = parsePort(process.argv);

  const headers = (extra: Record<string, string>): Record<string, string> => ({ ...SECURITY_HEADERS, "Cache-Control": "no-store", ...extra });
  const sendJson = <T>(res: ServerResponse, status: number, body: ApiResponse<T>): void => {
    const text = JSON.stringify(body);
    res.writeHead(status, headers({ "Content-Type": "application/json; charset=utf-8", "Content-Length": String(Buffer.byteLength(text)) }));
    res.end(text);
  };
  const sendError = (res: ServerResponse, status: number, error: AppError): void => sendJson(res, status, { ok: false, error });

  const readBody = (req: IncomingMessage, limit: number): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      let tooBig = false;
      req.on("data", (c: Buffer) => {
        if (tooBig) return; // discard the rest; the 413 is sent once, then the connection closes
        size += c.length;
        if (size > limit) {
          tooBig = true;
          chunks.length = 0;
          reject(new Error("OVERSIZED"));
        } else chunks.push(c);
      });
      req.on("end", () => {
        if (tooBig) return;
        try {
          resolve(size === 0 ? {} : (JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown));
        } catch {
          reject(new Error("INVALID"));
        }
      });
      req.on("error", reject);
    });

  const status = (): LauncherStatus => ({
    launcher: "development",
    conductor: runtime.state,
    network: "loopback-isolated",
    appInstalled: runtime.appInstalled,
    allowedFunctions: ALLOWED_FUNCTIONS.map(([z, f]) => `${z}.${f}`),
    projectPersistence: "holochain-private",
    dnaHash,
    publishing: { state: runtime.publishingState, network: runtime.publishingNetwork, publishingDna: runtime.publishingDna() },
    siteImport: isolation.available ? { state: "available", reason: null } : { state: "unavailable", reason: isolation.reason },
  });

  async function handleApi(req: IncomingMessage, res: ServerResponse, urlPath: string): Promise<void> {
    // The import body can be ~22 MiB: authenticate and check the declared length BEFORE reading.
    if (urlPath === API_PATHS.importRun) {
      const pre = sessions.check(bearerToken(req.headers.authorization));
      if (pre !== "valid") {
        res.setHeader("Connection", "close");
        sendError(res, 401, appError(pre === "expired" ? "SESSION_EXPIRED" : "SESSION_REQUIRED"));
        req.destroy();
        return;
      }
      const declared = Number(req.headers["content-length"] ?? Number.NaN);
      if (!Number.isSafeInteger(declared) || declared > maxBodyBytes(urlPath)) {
        res.setHeader("Connection", "close");
        sendError(res, Number.isSafeInteger(declared) ? 413 : 411, appError(Number.isSafeInteger(declared) ? "OVERSIZED" : "INVALID_INPUT", { operation: "import.inspect" }));
        req.destroy();
        return;
      }
    }
    let body: unknown;
    try {
      body = await readBody(req, maxBodyBytes(urlPath));
    } catch (e) {
      const code = e instanceof Error && e.message === "OVERSIZED" ? "OVERSIZED" : "INVALID_INPUT";
      if (code === "OVERSIZED") res.setHeader("Connection", "close");
      sendError(res, code === "OVERSIZED" ? 413 : 400, appError(code));
      return;
    }

    if (urlPath === API_PATHS.session) {
      const secret = typeof body === "object" && body !== null ? (body as Record<string, unknown>)["launchSecret"] : undefined;
      if (typeof secret !== "string" || !TOKEN_PATTERN.test(secret)) {
        sendError(res, 400, appError("INVALID_INPUT", { operation: "session.create" }));
        return;
      }
      const token = sessions.exchange(secret);
      if (token === null) {
        log("launch link rejected (invalid, expired or already used)");
        sendError(res, 401, appError("LAUNCH_LINK_INVALID", { operation: "session.create" }));
        return;
      }
      log("browser session established (previous session, if any, ended)");
      sendJson<SessionResponse>(res, 200, { ok: true, value: { sessionToken: token, idleTimeoutSeconds: SESSION_IDLE_MS / 1000 } });
      return;
    }

    const check = sessions.check(bearerToken(req.headers.authorization));
    if (check !== "valid") {
      sendError(res, 401, appError(check === "expired" ? "SESSION_EXPIRED" : "SESSION_REQUIRED"));
      return;
    }
    switch (urlPath) {
      case API_PATHS.status:
        sendJson(res, 200, { ok: true, value: status() });
        return;
      case API_PATHS.ping: {
        if (runtime.state === "starting") {
          sendError(res, 503, appError("CONDUCTOR_STARTING", { operation: "zome.ping" }));
          return;
        }
        const r = await runtime.ping();
        if (r.ok) sendJson(res, 200, r);
        else sendError(res, r.error.code === "CONDUCTOR_UNAVAILABLE" ? 503 : 502, r.error);
        return;
      }
      case API_PATHS.importRun: {
        const r = await importRun(isolation, body);
        if (r.ok) sendJson(res, 200, r);
        else sendError(res, httpStatusFor(r.error.code), r.error);
        return;
      }
      case API_PATHS.importCancel: {
        const r = importCancel(body);
        if (r.ok) sendJson(res, 200, r);
        else sendError(res, httpStatusFor(r.error.code), r.error);
        return;
      }
      case API_PATHS.sessionEnd:
        sessions.end();
        log("browser session ended by the UI");
        sendJson(res, 200, { ok: true, value: null });
        return;
      default: {
        // Publishing: a separate fixed table; it can only READ the website cell.
        const pub = isPublishingPath(urlPath) ? PUBLISHING_HANDLERS[urlPath] : undefined;
        if (pub !== undefined) {
          const r = await pub(runtime, body, confirmations);
          if (r.ok) sendJson(res, 200, r);
          else sendError(res, httpStatusFor(r.error.code), r.error);
          return;
        }
        // Persistence: a fixed table of typed endpoints, one zome function each.
        const handler = isPersistencePath(urlPath) ? PERSISTENCE_HANDLERS[urlPath] : undefined;
        if (handler === undefined) {
          sendError(res, 404, appError("NOT_FOUND"));
          return;
        }
        const r = await handler(runtime, body);
        if (r.ok) sendJson(res, 200, r);
        else sendError(res, httpStatusFor(r.error.code), r.error);
      }
    }
  }

  function handleStatic(req: IncomingMessage, res: ServerResponse, urlPath: string): void {
    const rel = resolveStatic(urlPath, files);
    if (rel === undefined) {
      res.writeHead(404, headers({ "Content-Type": "text/plain; charset=utf-8" }));
      res.end("Not found");
      return;
    }
    const data = readFileSync(path.join(UI_DIST, rel));
    const type = CONTENT_TYPES[path.extname(rel)] ?? "application/octet-stream";
    res.writeHead(200, headers({ "Content-Type": type, "Content-Length": String(data.length) }));
    res.end(req.method === "HEAD" ? undefined : data);
  }

  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 30_000 }, (req, res) => {
    let urlPath = "/";
    try {
      urlPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      sendError(res, 400, appError("INVALID_INPUT"));
      return;
    }
    const decision = admit(
      {
        method: req.method,
        path: urlPath,
        host: req.headers.host,
        origin: req.headers.origin,
        contentType: req.headers["content-type"],
        secFetchSite: typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"] : undefined,
      },
      port,
    );
    if (!decision.allow) {
      if (urlPath.startsWith("/api/")) log(`refused API request: ${decision.code} (HTTP ${decision.status})`);
      sendError(res, decision.status, appError(decision.code));
      return;
    }
    if (decision.kind === "static") {
      handleStatic(req, res, urlPath);
      return;
    }
    handleApi(req, res, urlPath).catch((e: unknown) => {
      log(`API handler error: ${formatForLog(classifyError(e, "launcher.status"))}`);
      if (!res.headersSent) sendError(res, 500, appError("INTERNAL"));
    });
  });
  server.on("clientError", (_e, socket) => socket.destroy());

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (addr === null || typeof addr === "string") throw new Error("no address");
  port = addr.port;
  const origin = launcherOrigin(port);

  const printLaunchLink = (): void => {
    const secret = sessions.issueLaunchSecret();
    // Terminal only (never the log file). Fragment: not sent to servers or in Referer.
    console.log(`LAUNCH_URL ${origin}/#launch=${secret}`);
  };

  console.log("");
  console.log("  OpenWeb Studio — DEVELOPMENT LAUNCHER (not for production use)");
  console.log(`  Listening on ${origin} (loopback only). Holochain: isolated, project-owned network.`);
  console.log("  Open the launch link below in a browser on this computer. It works once and expires in 2 minutes.");
  console.log("  Press Enter for a new link. Press Ctrl+C to stop (signing access is revoked on stop).");
  console.log("");
  console.log(`LAUNCHER_LISTENING ${origin}`);
  console.log(isolation.available ? "SITE_IMPORT available" : `SITE_IMPORT unavailable ${isolation.reason}`);
  log(isolation.available ? `website import available (isolated import process, child ${isolation.childDigest.slice(0, 12)})` : `website import unavailable: ${isolation.reason}${"detail" in isolation && isolation.detail ? ` (${isolation.detail})` : ""}`);
  log(`listening on ${origin}`);
  printLaunchLink();

  if (process.stdin.readable) {
    createInterface({ input: process.stdin }).on("line", () => printLaunchLink());
  }

  onShutdown(async () => {
    log("shutting down: ending sessions, revoking signing capability, stopping conductor");
    sessions.endAll();
    cancelAnyImport();
    server.close();
    const { revoked } = await runtime.stop();
    console.log(`LAUNCHER_STOPPED revoked=${revoked}`);
  });

  try {
    await runtime.start();
    console.log("CONDUCTOR_READY");
  } catch (e) {
    runtime.state = "failed";
    if (e instanceof DnaMismatchError) {
      log("refusing to use this data directory: it belongs to a different DNA (nothing was changed). Use the default directory or another --state-dir.");
      console.log("CONDUCTOR_FAILED DNA_MISMATCH");
      return;
    }
    const ae = classifyError(e, "admin.connect");
    log(`Holochain failed to start: ${formatForLog(ae)} (see .dev/launcher/c/conductor.log)`);
    console.log(`CONDUCTOR_FAILED ${ae.code}`);
  }
}

main().catch((e: unknown) => {
  // Startup configuration errors are our own fixed strings, not conductor output.
  console.error(`LAUNCHER ERROR: ${e instanceof Error && /^(ui\/dist|workdir|--port|--state-dir|--publishing|--bootstrap-url)/.test(e.message) ? e.message : formatForLog(classifyError(e, "launcher.status"))}`);
  process.exit(1);
});
