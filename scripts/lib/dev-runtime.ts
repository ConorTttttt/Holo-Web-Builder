/**
 * Development-only runtime helpers: start and stop project-owned Holochain
 * processes on loopback, with isolated data directories under `.dev/`.
 *
 * SECURITY: development use only. Never package this as the production desktop
 * security architecture (see docs/adr/0002-dev-launcher-not-hc-spin.md).
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, mkdirSync, writeFileSync } from "node:fs";
import { createServer, connect as tcpConnect } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";

export const LOOPBACK = "127.0.0.1";
/** Linux sockaddr_un.sun_path is 108 bytes including the terminating NUL. */
export const MAX_UNIX_SOCKET_PATH = 107;

/** Short random id for run directories (keeps Unix socket paths short). */
export function shortId(): string {
  return randomBytes(4).toString("hex");
}

/** Ask the OS for a currently free TCP port on loopback. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, LOOPBACK, () => {
      const addr = srv.address();
      if (addr === null || typeof addr === "string") {
        srv.close();
        reject(new Error("could not allocate a port"));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

export async function waitForTcp(port: number, timeoutMs: number, host: string = LOOPBACK): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ok = await new Promise<boolean>((resolve) => {
      const sock = tcpConnect({ host, port }, () => {
        sock.destroy();
        resolve(true);
      });
      sock.on("error", () => resolve(false));
    });
    if (ok) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${host}:${port}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export interface ManagedProcess {
  name: string;
  child: ChildProcess;
  logFile: string;
}

const managed = new Set<ManagedProcess>();

/** Terminate every process started through spawnManaged (only ours). */
export function killAll(): void {
  for (const p of managed) {
    if (p.child.exitCode === null) p.child.kill("SIGTERM");
  }
}
process.on("exit", killAll);

let shutdownHook: (() => Promise<void>) | null = null;
let shuttingDown = false;
/**
 * Register an async cleanup (e.g. revoking signing capabilities) to run on
 * SIGINT/SIGTERM before child processes are killed. Bounded to 20 s.
 */
export function onShutdown(fn: () => Promise<void>): void {
  shutdownHook = fn;
}
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const done = (): void => {
      killAll();
      process.exit(130);
    };
    if (shutdownHook === null) {
      done();
      return;
    }
    setTimeout(done, 20_000).unref();
    shutdownHook().then(done, done);
  });
}

/** Spawn a process we own; stdout/stderr go to a log file, never to our console. */
export function spawnManaged(
  name: string,
  cmd: string,
  args: string[],
  logFile: string,
  stdinText?: string,
): ManagedProcess {
  const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], detached: false });
  const log = createWriteStream(logFile, { flags: "a" });
  child.stdout?.pipe(log);
  child.stderr?.pipe(log);
  if (stdinText !== undefined) child.stdin?.end(stdinText);
  else child.stdin?.end();
  const mp: ManagedProcess = { name, child, logFile };
  managed.add(mp);
  child.on("exit", () => managed.delete(mp));
  return mp;
}

export async function stopManaged(p: ManagedProcess, timeoutMs = 15_000): Promise<number | null> {
  if (p.child.exitCode !== null) return p.child.exitCode;
  const exited = new Promise<number | null>((resolve) => p.child.once("exit", (code) => resolve(code)));
  p.child.kill("SIGTERM");
  const timer = setTimeout(() => p.child.kill("SIGKILL"), timeoutMs);
  const code = await exited;
  clearTimeout(timer);
  return code;
}

/** Resolve once `needle` appears in the process's stdout or stderr. */
export function waitForOutput(p: ManagedProcess, needle: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let buf = "";
    const onData = (chunk: Buffer): void => {
      buf += chunk.toString("utf8");
      if (buf.includes(needle)) {
        cleanup();
        resolve();
      } else if (buf.length > 65_536) {
        buf = buf.slice(-4096);
      }
    };
    const onExit = (code: number | null): void => {
      cleanup();
      reject(new Error(`${p.name} exited (code ${String(code)}) before "${needle}"; see ${p.logFile}`));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`timed out waiting for "${needle}" from ${p.name}; see ${p.logFile}`));
    }, timeoutMs);
    const cleanup = (): void => {
      clearTimeout(timer);
      p.child.stdout?.off("data", onData);
      p.child.stderr?.off("data", onData);
      p.child.off("exit", onExit);
    };
    p.child.stdout?.on("data", onData);
    p.child.stderr?.on("data", onData);
    p.child.once("exit", onExit);
  });
}

export interface ConductorPaths {
  root: string;
  configPath: string;
  logFile: string;
}

export interface ConductorConfigInput {
  dir: string;
  adminPort: number;
  /** Only websocket clients presenting exactly this Origin may use the admin API. */
  adminOrigin: string;
  /** Project-owned, loopback-only bootstrap + relay server. */
  bootstrapUrl: string;
  relayUrl: string;
  /**
   * Milestone 6 virtual hosting lab ONLY: also accept a bootstrap/relay bound to a Docker
   * lab-bridge gateway on THIS machine (isLabBridgeAddress), so an isolated container
   * (docker --internal network, no route out) can join. Never a public address.
   */
  allowLabBridge?: boolean;
}

/**
 * A private 172.16.0.0/12 address assigned to a local Docker user bridge (`br-*`) on this
 * machine. Such a bridge is host-local: containers on an --internal network reach it,
 * nothing outside this machine does (docs/hosting/virtual-hosting-laboratory.md §3).
 */
export function isLabBridgeAddress(host: string): boolean {
  const m = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (m === null || Number(m[1]) < 16 || Number(m[1]) > 31) return false;
  return Object.entries(networkInterfaces()).some(([name, addrs]) => name.startsWith("br-") && (addrs ?? []).some((a) => a.family === "IPv4" && a.address === host));
}

/**
 * Write a conductor config whose every endpoint is loopback / project-owned.
 * We do not use `hc sandbox generate`: in hc 0.7.1 it writes public bootstrap and
 * relay URLs and runs the conductor with them while installing the app.
 * JSON is valid YAML, which avoids hand-quoting paths that contain spaces.
 */
function isLoopbackUrl(u: string): boolean {
  const host = new URL(u).hostname;
  return host === LOOPBACK || host === "localhost" || host === "[::1]";
}

export function writeConductorConfig(input: ConductorConfigInput): ConductorPaths {
  const lab = (u: string): boolean => input.allowLabBridge === true && isLabBridgeAddress(new URL(u).hostname);
  for (const u of [input.bootstrapUrl, input.relayUrl]) {
    if (!isLoopbackUrl(u) && !lab(u)) throw new Error("dev runtime only supports loopback bootstrap/relay URLs");
  }
  const root = path.resolve(input.dir);
  // Lair listens on a Unix socket at <lair_root>/socket. Linux limits socket
  // paths to 107 bytes (SUN_LEN); fail early with a clear message instead of a
  // conductor crash.
  const socketPath = path.join(root, "ks", "socket");
  if (Buffer.byteLength(socketPath) > MAX_UNIX_SOCKET_PATH) {
    throw new Error(
      `keystore socket path is ${Buffer.byteLength(socketPath)} bytes (max ${MAX_UNIX_SOCKET_PATH}); ` +
        "use a shorter run directory or a shorter checkout path",
    );
  }
  mkdirSync(root, { recursive: true });
  const config = {
    tracing_override: null,
    wasm_backend: null,
    data_root_path: root,
    keystore: { type: "lair_server_in_proc", lair_root: path.join(root, "ks") },
    admin_interfaces: [
      {
        driver: {
          type: "websocket",
          port: input.adminPort,
          danger_bind_addr: null,
          allowed_origins: input.adminOrigin,
        },
      },
    ],
    network: {
      base64_auth_material_bootstrap: null,
      base64_auth_material_relay: null,
      bootstrap_url: input.bootstrapUrl,
      relay_url: input.relayUrl,
      request_timeout_s: 60,
      target_arc_factor: 1,
      report: "none",
      // Plaintext relay is allowed ONLY because the relay is a project-owned
      // process bound to 127.0.0.1. Never enable this for non-loopback relays.
      // relay_url must always be set: without it iroh falls back to public n0 relays.
      // The lab bridge is equally host-local (isLabBridgeAddress).
      advanced: isLoopbackUrl(input.relayUrl) || lab(input.relayUrl) ? { irohTransport: { relayAllowPlainText: true } } : null,
    },
    db_sync_level: "Normal",
    tuning_params: null,
    tracing_scope: null,
  };
  const configPath = path.join(root, "conductor-config.yaml");
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  return { root, configPath, logFile: path.join(root, "conductor.log") };
}

/** A random per-run keystore passphrase. Held in memory only; never logged. */
export function newPassphrase(): string {
  return randomBytes(32).toString("base64url");
}

export function startConductor(paths: ConductorPaths, passphrase: string): ManagedProcess {
  return spawnManaged(
    "holochain",
    "holochain",
    ["--piped", "-c", paths.configPath],
    paths.logFile,
    passphrase + "\n",
  );
}

export function startBootstrap(
  dir: string,
  port: number,
  quicPort: number,
  /** Loopback (default), or a Docker lab-bridge gateway for the M6 hosting lab. */
  host: string = LOOPBACK,
): ManagedProcess {
  if (host !== LOOPBACK && !isLabBridgeAddress(host)) throw new Error("bootstrap must bind loopback or a local lab bridge");
  return spawnManaged(
    "kitsune2-bootstrap-srv",
    "kitsune2-bootstrap-srv",
    ["--listen", `${host}:${port}`, "--quic-bind-addr", `${host}:${quicPort}`],
    path.join(dir, "bootstrap.log"),
  );
}

/**
 * DNA hash of a .dna bundle, computed by the pinned `hc` (refuses any other
 * version: the global 0.7.0 must never be used, CLAUDE.md).
 */
export function dnaHashOf(dnaPath: string): string {
  const version = execFileSync("hc", ["--version"], { encoding: "utf8" }).trim();
  if (version !== "holochain_cli 0.7.1") throw new Error("hc 0.7.1 is required: run inside `nix develop`");
  const hash = execFileSync("hc", ["dna", "hash", dnaPath], { encoding: "utf8" }).trim();
  if (!/^uhC0k[A-Za-z0-9_-]{48}$/.test(hash)) throw new Error("unexpected `hc dna hash` output");
  return hash;
}
